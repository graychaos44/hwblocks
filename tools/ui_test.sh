#!/usr/bin/env bash
set -euo pipefail
export OMP_NUM_THREADS=2
cd "$(dirname "$0")/.."
node tools/ui_test.js "$@"
