# Benchmark results

Environment: Windows_NT 10.0.26300 (x64), Intel(R) Core(TM) Ultra 7 155U (14 logical cores), 31.5 GB RAM, Node v24.22.1.
Chain: Hardhat node, interval mining 2000 ms (chainId 31337). Commit 09fba70. 

## E1 Registration (ANCHOR_MODE none / single / batch; batch interval 10 s)
_not run_

## E2 Gas per FIR versus batch size
| batchSize | singleTotalGas | singleMeasured | batchTxGas | gasPerFirSingle | gasPerFirBatch | savingPct | transactionsSingle | transactionsBatch | proofLength | treeBuildMs | allProofsMs | verifyProofUs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 50591 | true | 50568 | 50591 | 50568 | 0 | 1 | 1 | 0 | 0.056 | 0 | 2.5 |
| 2 | 101182 | true | 50568 | 50591 | 25284 | 50 | 2 | 1 | 1 | 0.065 | 0.2 | 17 |
| 4 | 202364 | true | 50568 | 50591 | 12642 | 75 | 4 | 1 | 2 | 0.039 | 0.2 | 23.1 |
| 8 | 404728 | true | 50568 | 50591 | 6321 | 87.5 | 8 | 1 | 3 | 0.095 | 0.7 | 30 |
| 16 | 809456 | true | 50568 | 50591 | 3160.5 | 93.8 | 16 | 1 | 4 | 0.348 | 2.3 | 36.6 |
| 32 | 1618864 | true | 50568 | 50589.5 | 1580.3 | 96.9 | 32 | 1 | 5 | 0.285 | 10.1 | 44.1 |
| 64 | 3237704 | true | 50568 | 50589.1 | 790.1 | 98.4 | 64 | 1 | 6 | 1.029 | 64.4 | 59.5 |
| 128 | 6475479 | false | 50568 | 50589.7 | 395.1 | 99.2 | 128 | 1 | 7 | 0.937 | 162.3 | 55.9 |
| 256 | 12950957 | false | 50568 | 50589.7 | 197.5 | 99.6 | 256 | 1 | 8 | 2.954 | 633.6 | 73.3 |
| 512 | 25901915 | false | 50568 | 50589.7 | 98.8 | 99.8 | 512 | 1 | 9 | 5.084 | 2483.3 | 78 |
| 1024 | 51803829 | false | 50556 | 50589.7 | 49.4 | 99.9 | 1024 | 1 | 10 | 9.157 | 10037.4 | 78.5 |

## E3 Verification latency
_not run_

## E4 Batch interval (one FIR every 1000 ms for 90 s)
_not run_

## E5 Tamper campaign
_not run_
