//! C 호출 경계. 포인터의 소유권과 유효 기간은 include/hwcore.h에 적었다.
#![deny(unsafe_op_in_unsafe_fn)]

#[cfg(not(panic = "unwind"))]
compile_error!("C 호출 중 패닉을 오류로 돌려주려면 panic=unwind 설정이 필요합니다.");

use hwcore::{Circuit, Runner};
use std::borrow::Cow;
use std::cell::RefCell;
use std::ffi::{c_char, c_int, CStr, CString};
use std::panic::{catch_unwind, AssertUnwindSafe, UnwindSafe};
use std::ptr;

struct Handle {
    runner: Runner<Circuit>,
    inputs: Vec<Option<f32>>,
    // 실행기가 실패한 틱의 중간값을 보관할 수 있어 성공한 출력만 따로 둔다.
    outputs: Vec<f32>,
}

impl Handle {
    fn new(circuit: Circuit) -> Self {
        let runner = Runner::new(circuit);
        Self {
            inputs: vec![None; runner.input_count()],
            outputs: vec![0.0; runner.output_count()],
            runner,
        }
    }
}

thread_local! {
    static ERROR: RefCell<Cow<'static, CStr>> = const { RefCell::new(Cow::Borrowed(c"")) };
}

const NO_HANDLE: &str = "회로 핸들이 없습니다.";

// 오류를 만드는 과정까지 감싼다. 회로 이름에는 널 문자가 들어갈 수 있다.
fn guard<T>(failure: T, run: impl FnOnce() -> Result<T, String> + UnwindSafe) -> T {
    let result = catch_unwind(|| {
        run().map_err(|msg| CString::new(msg.replace('\0', "\\0")).expect("널 문자 치환"))
    });
    let (value, message) = match result {
        Ok(Ok(value)) => (value, Cow::Borrowed(c"")),
        Ok(Err(error)) => (failure, Cow::Owned(error)),
        Err(payload) => {
            // 패닉 자료를 해제하는 과정에서 다시 패닉이 날 수 있다.
            if let Err(nested) = catch_unwind(AssertUnwindSafe(|| drop(payload))) {
                std::mem::forget(nested);
            }
            (
                failure,
                Cow::Borrowed(c"러스트 패닉이 발생했습니다. 회로를 닫으세요."),
            )
        }
    };
    let _ = ERROR.try_with(|slot| {
        if let Ok(mut error) = slot.try_borrow_mut() {
            *error = message;
        }
    });
    value
}

#[no_mangle]
extern "C" fn hwcore_last_error() -> *const c_char {
    // 이 조회는 기존 문자열을 바꾸지 않는다. 스레드 종료 중에도 패닉을 피한다.
    let unavailable = c"오류 문자열을 읽을 수 없습니다.".as_ptr();
    ERROR
        .try_with(|slot| slot.try_borrow().map_or(unavailable, |s| s.as_ptr()))
        .unwrap_or(unavailable)
}

#[no_mangle]
unsafe extern "C" fn hwcore_open(path: *const c_char) -> *mut Handle {
    guard(ptr::null_mut(), || {
        if path.is_null() {
            return Err("회로 경로가 없습니다.".into());
        }
        // 호출자가 널 문자까지 읽을 수 있는 경로를 빌려준다.
        let path = unsafe { CStr::from_ptr(path) }
            .to_str()
            .map_err(|_| "회로 경로가 UTF-8이 아닙니다.")?;
        let circuit = Circuit::from_file(path).map_err(|e| e.to_string())?;
        Ok(Box::into_raw(Box::new(Handle::new(circuit))))
    })
}

#[no_mangle]
unsafe extern "C" fn hwcore_counts(
    h: *const Handle,
    inputs: *mut usize,
    outputs: *mut usize,
) -> c_int {
    guard(-1, || {
        // 널이 아니면 열려 있는 핸들이며 호출 중 닫히지 않는다.
        let h = unsafe { h.as_ref() }.ok_or(NO_HANDLE)?;
        if inputs.is_null() || outputs.is_null() || inputs == outputs {
            return Err("입력과 출력 개수를 받을 변수가 각각 필요합니다.".into());
        }
        // 호출자가 제공한 두 변수의 이전 값은 읽지 않는다.
        unsafe {
            inputs.write(h.inputs.len());
            outputs.write(h.outputs.len());
        }
        Ok(0)
    })
}

#[no_mangle]
unsafe extern "C" fn hwcore_set_inputs(h: *mut Handle, values: *const f32, count: usize) -> c_int {
    guard(-1, || {
        // 호출 동안 핸들을 독점하며 입력 배열은 핸들과 별개다.
        let h = unsafe { h.as_mut() }.ok_or(NO_HANDLE)?;
        if count != h.inputs.len() || (count != 0 && values.is_null()) {
            return Err(format!("입력 {}개가 필요합니다.", h.inputs.len()));
        }
        if count != 0 {
            // 길이는 할당된 입력 칸 수로 검증했다. 배열은 이번 호출에서만 읽는다.
            let row = unsafe { std::slice::from_raw_parts(values, count) };
            if !row.iter().all(|v| v.is_finite()) {
                return Err("입력에는 유한한 수만 쓸 수 있습니다.".into());
            }
            for (slot, &value) in h.inputs.iter_mut().zip(row) {
                *slot = Some(value);
            }
        }
        Ok(0)
    })
}

#[no_mangle]
unsafe extern "C" fn hwcore_tick(h: *mut Handle) -> u64 {
    guard(0, || {
        // 호출 동안 열려 있는 핸들을 독점한다.
        let h = unsafe { h.as_mut() }.ok_or(NO_HANDLE)?;
        let tick = h.runner.advance(&h.inputs);
        h.inputs.fill(None);
        let tick = tick.map_err(|e| e.to_string())?;
        for (i, out) in h.outputs.iter_mut().enumerate() {
            *out = h.runner.output(i);
        }
        Ok(tick)
    })
}

#[no_mangle]
unsafe extern "C" fn hwcore_read_outputs(
    h: *const Handle,
    values: *mut f32,
    count: usize,
) -> c_int {
    guard(-1, || {
        // 호출 동안 핸들이 유효하며 출력 배열과 겹치지 않는다.
        let h = unsafe { h.as_ref() }.ok_or(NO_HANDLE)?;
        if count != h.outputs.len() || (count != 0 && values.is_null()) {
            return Err(format!(
                "출력 {}개를 받을 공간이 필요합니다.",
                h.outputs.len()
            ));
        }
        if h.runner.tick() == 0 {
            return Err("먼저 한 틱을 실행하세요.".into());
        }
        if count != 0 {
            // 호출자가 제공한 공간에 이전 값을 읽지 않고 복사한다.
            unsafe { ptr::copy_nonoverlapping(h.outputs.as_ptr(), values, count) };
        }
        Ok(0)
    })
}

#[no_mangle]
unsafe extern "C" fn hwcore_close(h: *mut Handle) -> c_int {
    guard(-1, || {
        if !h.is_null() {
            // 열 때 넘긴 상자를 정확히 한 번 되찾는다.
            unsafe { drop(Box::from_raw(h)) };
        }
        Ok(0)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn error() -> String {
        // 다음 호출 전에 스레드의 오류 문구를 복사한다.
        unsafe { CStr::from_ptr(hwcore_last_error()) }
            .to_str()
            .unwrap()
            .to_owned()
    }

    fn circuit() -> Circuit {
        let json = hwcore::parse_json(include_bytes!("../../../examples/table.json")).unwrap();
        let program = hwcore::compile(&json, &[]).unwrap();
        Circuit::from_bytes(&hwcore::export_hwc(&program)).unwrap()
    }

    #[test]
    fn errors_are_local_to_each_thread() {
        unsafe {
            assert!(hwcore_open(ptr::null()).is_null());
            let first = error();
            assert!(!first.is_empty());
            std::thread::spawn(|| {
                assert!(error().is_empty());
                assert_eq!(hwcore_tick(ptr::null_mut()), 0);
                assert_eq!(error(), NO_HANDLE);
            })
            .join()
            .unwrap();
            assert_eq!(error(), first);
            assert!(hwcore_open(c"\xff".as_ptr()).is_null());
            assert!(error().contains("UTF-8"));
            assert_eq!(hwcore_close(ptr::null_mut()), 0);
            assert!(error().is_empty());
        }
    }

    #[test]
    fn inputs_are_copied_and_failed_ticks_keep_the_last_output() {
        let mut c = circuit();
        // 첫 입력을 직접 출력해 음의 0과 실패한 틱의 중간값 노출 여부를 검사한다.
        c.outputs.truncate(1);
        c.outputs[0].pos = 0;
        c.cells[1].name = "배\0율".into();
        let h = Box::into_raw(Box::new(Handle::new(c)));
        let (mut ni, mut no) = (0, 0);
        let mut output = 7.0;
        let mut input = [-0.0, 1.0];
        unsafe {
            assert_eq!(hwcore_counts(h, &mut ni, &mut no), 0);
            assert_eq!((ni, no), (2, 1));
            assert_eq!(hwcore_counts(h, &mut ni, ptr::null_mut()), -1);
            assert_eq!(hwcore_read_outputs(h, &mut output, no), -1);
            assert_eq!(output, 7.0);
            assert_eq!(hwcore_set_inputs(h, input.as_ptr(), ni), 0);
            input[0] = 3.0;
            assert_eq!(hwcore_set_inputs(h, input.as_ptr(), usize::MAX), -1);
            assert_eq!(hwcore_set_inputs(h, ptr::null(), ni), -1);
            assert_eq!(hwcore_set_inputs(h, [1.0, f32::NAN].as_ptr(), ni), -1);
            assert_eq!(hwcore_tick(h), 1);
            assert!(error().is_empty());
            assert_eq!(hwcore_read_outputs(h, &mut output, 0), -1);
            assert_eq!(hwcore_read_outputs(h, ptr::null_mut(), no), -1);
            assert_eq!(output, 7.0);
            assert_eq!(hwcore_read_outputs(h, &mut output, no), 0);
            assert_eq!(output.to_bits(), (-0.0_f32).to_bits());

            input[1] = 4.0;
            assert_eq!(hwcore_set_inputs(h, input.as_ptr(), ni), 0);
            assert_eq!(hwcore_tick(h), 0);
            assert!(error().contains("배\\0율"));
            assert_eq!(hwcore_read_outputs(h, &mut output, no), 0);
            assert_eq!(output.to_bits(), (-0.0_f32).to_bits());
            assert_eq!(hwcore_tick(h), 2);
            assert_eq!(hwcore_read_outputs(h, &mut output, no), 0);
            assert_eq!(output.to_bits(), (-0.0_f32).to_bits());
            assert_eq!(hwcore_close(h), 0);
        }
    }

    #[test]
    fn empty_buffers_accept_null() {
        let mut c = circuit();
        for cell in &mut c.cells {
            cell.policy = hwcore::Policy::Constant;
        }
        c.outputs.clear();
        let mut h = Handle::new(c);
        unsafe {
            assert_eq!(hwcore_set_inputs(&mut h, ptr::null(), 0), 0);
            assert_eq!(hwcore_tick(&mut h), 1);
            assert_eq!(hwcore_read_outputs(&h, ptr::null_mut(), 0), 0);
        }
    }

    #[test]
    fn panic_in_tick_becomes_an_error() {
        let mut c = circuit();
        // 파일 검사로는 통과할 수 없는 출력 위치를 내부에서 심어 실제 패닉을 낸다.
        c.outputs[0].pos = u32::MAX;
        let h = Box::into_raw(Box::new(Handle::new(c)));
        unsafe {
            assert_eq!(hwcore_tick(h), 0);
            assert!(error().contains("패닉"));
            assert_eq!(hwcore_close(h), 0);
        }
    }
}
