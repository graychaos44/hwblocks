# Reference source snapshots

Retrieved through the web tool on 2026-10-28 because shell DNS was unavailable. Line labels were removed from the complete raw source page; one trailing blank line was added. These are source snapshots, not a package installation. Only tools/classic_source_check.py imports them. Training imports only py/hwblocks_classic_nets.py.

- dt_net_2d.py and blocks.py: https://github.com/aks2203/deep-thinking/tree/main/deepthinking/models (official Bansal 2022 and Schwarzschild 2021 implementation). MIT license in DT_LICENSE.
- vin.py: https://github.com/avivt/VIN/blob/master/vin.py (official Tamar 2016 Theano implementation, read as reference, not executable here).
- vin_pytorch.py: https://github.com/kentsommer/pytorch-value-iteration-networks/blob/master/model.py (PyTorch implementation linked by the official VIN repository; executed without modifications for parity).
- Shisen-Sho BFS source and Kotlin implementation: https://italankin.me/blog/shisen-sho-bfs/ and https://github.com/italankin/shisensho-base . Existing py/hwblocks_paths.py:sichuan_rule uses the same direction and turn state principle with dominance pruning.

No reference code is used to compute network predictions in training. The parity check copies identical random weights and compares raw outputs on identical random inputs; it does not claim the modified task output heads have upstream counterparts.

## Notes added when these files were committed (2026-12-06)

- These five files (dt_net_2d.py, blocks.py, vin.py, vin_pytorch.py, DT_LICENSE) are committed in git so that a fresh clone does not need a download. `tools/bootstrap_out.sh` checks their sha256 and fails on any difference.
- Re-downloading the raw files from the URLs above does not give the same bytes: the 2026-10-28 snapshot lacks some blank lines that the current upstream raw files have, and a rule that restores exactly those lines was not found. So the committed copies are the reference, not a fresh download.
- Licenses: DT_LICENSE (deep-thinking, MIT), VIN_LICENSE (avivt/VIN, upstream LICENSE.md), VIN_PYTORCH_LICENSE (kentsommer, upstream LICENSE).
