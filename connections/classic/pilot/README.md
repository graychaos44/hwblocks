# Excluded pilot runs

wrong_prior: an initial transpose error used the old forward encoding in place of its inverse. These runs are invalid for the intended comparison and are excluded from every report table. Corrected hill and CEM runs have the _v2 suffix in the parent directory.

batch128: the first ReLU grid used batch 128 and no gradient clip, following the v10 document. Source inspection showed that the actual v10 ceiling used batch 16 and clip 10. These pilot runs are preserved but excluded from the reported baseline and tuning selection. Reported ReLU runs use the relu_v10 name and clip 10 throughout.

Both directories preserve initial records rather than overwriting their measurements. The initialization error and document/code discrepancy were corrected before final selection.
