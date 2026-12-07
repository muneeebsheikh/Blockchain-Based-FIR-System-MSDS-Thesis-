# Benchmark results

Environment: Windows_NT 10.0.26300 (x64), Intel(R) Core(TM) Ultra 7 155U (14 logical cores), 31.5 GB RAM, Node v24.22.1.
Chain: Hardhat node, interval mining 2000 ms (chainId 31337). Commit 8858522. 

## E1 Registration (ANCHOR_MODE none / single / batch; batch interval 10 s)
| mode | concurrency | requests | ok | errors | wallMs | throughputPerS | latencyMeanMs | latencyP50Ms | latencyP95Ms | latencyP99Ms | anchoredP50Ms | anchoredP95Ms | anchoredMaxMs | transactions | gasPerFirMean |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| single | 1 | 64 | 64 | 0 | 128410 | 0.5 | 2006.4 | 2346.9 | 2438.2 | 2498.4 | 2312 | 2379 | 2447 | 64 | 50590.3 |
| single | 8 | 64 | 64 | 0 | 18635 | 3.4 | 2182.7 | 2332.9 | 3381 | 3411.7 | 2277 | 3302 | 3326 | 64 | 50589.3 |
| single | 32 | 64 | 64 | 0 | 11794 | 5.4 | 4921 | 5643.9 | 6182.2 | 7657.9 | 5421 | 6152 | 7450 | 64 | 50589.7 |
| batch | 1 | 64 | 64 | 0 | 1143 | 56 | 17.9 | 16.8 | 20.5 | 69.9 | 3986 | 4488 | 4598 | 1 | 790.1 |
| batch | 8 | 64 | 64 | 0 | 534 | 119.8 | 66 | 60.7 | 105.6 | 115.9 | 5060 | 5303 | 5329 | 1 | 790.1 |
| batch | 32 | 64 | 64 | 0 | 540 | 118.5 | 249.6 | 246.8 | 349.5 | 352.3 | 2415 | 2619 | 2638 | 1 | 790.1 |
| none | 1 | 64 | 64 | 0 | 1038 | 61.7 | 16.2 | 15.9 | 19.5 | 24.2 |  |  |  | 0 |  |
| none | 8 | 64 | 64 | 0 | 450 | 142.2 | 55.7 | 55.1 | 65.1 | 70.9 |  |  |  | 0 |  |
| none | 32 | 64 | 64 | 0 | 462 | 138.5 | 211.8 | 211.1 | 271.9 | 280.5 |  |  |  | 0 |  |

## E2 Gas per FIR versus batch size
| batchSize | singleTotalGas | singleMeasured | batchTxGas | gasPerFirSingle | gasPerFirBatch | savingPct | transactionsSingle | transactionsBatch | proofLength | treeBuildMs | allProofsMs | verifyProofUs |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 50591 | true | 50568 | 50591 | 50568 | 0 | 1 | 1 | 0 | 0.079 | 0 | 3.9 |
| 2 | 101182 | true | 50568 | 50591 | 25284 | 50 | 2 | 1 | 1 | 0.144 | 0.1 | 28.8 |
| 4 | 202352 | true | 50568 | 50588 | 12642 | 75 | 4 | 1 | 2 | 0.063 | 0.2 | 39.8 |
| 8 | 404716 | true | 50568 | 50589.5 | 6321 | 87.5 | 8 | 1 | 3 | 0.115 | 0.1 | 59.9 |
| 16 | 809432 | true | 50568 | 50589.5 | 3160.5 | 93.8 | 16 | 1 | 4 | 0.492 | 0.4 | 66.7 |
| 32 | 1618864 | true | 50556 | 50589.5 | 1579.9 | 96.9 | 32 | 1 | 5 | 0.611 | 0.7 | 77.1 |
| 64 | 3237680 | true | 50568 | 50588.8 | 790.1 | 98.4 | 64 | 1 | 6 | 0.847 | 1.2 | 98.2 |
| 128 | 6475406 | false | 50568 | 50589.1 | 395.1 | 99.2 | 128 | 1 | 7 | 2.214 | 3.1 | 100.9 |
| 256 | 12950812 | false | 50544 | 50589.1 | 197.4 | 99.6 | 256 | 1 | 8 | 4.027 | 6 | 114.6 |
| 512 | 25901624 | false | 50568 | 50589.1 | 98.8 | 99.8 | 512 | 1 | 9 | 7.375 | 14.1 | 131 |
| 1024 | 51803249 | false | 50568 | 50589.1 | 49.4 | 99.9 | 1024 | 1 | 10 | 16.057 | 31.6 | 148 |

## E3 Verification latency
| kind | samples | expectedResultCount | latencyMeanMs | latencyP50Ms | latencyP95Ms |
|---|---|---|---|---|---|
| single_hash | 30 | 30 | 49 | 45.7 | 50.9 |
| merkle_batch | 30 | 30 | 47.3 | 46.9 | 63.4 |
| pending | 30 | 30 | 13.5 | 13 | 19.8 |
| public_receipt | 30 | 30 | 14.3 | 14.2 | 15.9 |

## E4 Batch interval (one FIR every 1000 ms for 90 s)
| intervalS | firs | anchored | batches | meanBatchSize | pendingMeanS | pendingP50S | pendingP95S | pendingMaxS | gasPerFir |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 89 | 89 | 7 | 12.7 | 9.2 | 9.3 | 15.8 | 17.3 | 3977.3 |
| 30 | 90 | 90 | 3 | 30 | 20.9 | 21.4 | 35.2 | 36.6 | 1685.6 |
| 60 | 90 | 90 | 2 | 45 | 39.8 | 43.7 | 64.2 | 66.2 | 1123.7 |

## E5 Tamper campaign
20/20 integrity test cases passed. Campaign of 100 anchored FIRs (seed 4242): 44/44 tampered FIRs detected, 0/56 false positives.

## E6 Fault injection
| scenario | faultS | submittedDuringFault | acceptedDuringFault | firsAffected | anchoredAfterRecovery | lost | batches | recoveryS | httpStatus | strandedAtCrash | reusedOnChainBatch |
|---|---|---|---|---|---|---|---|---|---|---|---|
| F1 chain outage, batch mode | 40 | 20 | 20 | 30 | 30 | 0 | 1 | 5.9 |  |  |  |
| F2 chain outage, single mode |  | 10 | 0 | 0 |  |  |  |  | 502 |  |  |
| F3 backend crash with pending FIRs | 3 | 0 |  | 20 | 20 | 0 | 1 | 27.6 |  |  |  |
| F4 backend crash during a batch flush | 3 | 0 |  | 20 | 20 | 0 | 1 | 2.4 |  | 20 |  |
| F5 crash after anchor mined, before database update |  | 0 |  | 20 | 20 | 0 | 1 | 2.6 |  | 20 | true |

## E7 JMeter cross-check
| tool | mode | threads | requests | ok | errors | throughputPerS | latencyP50Ms | latencyP95Ms | latencyP99Ms |
|---|---|---|---|---|---|---|---|---|---|
| JMeter 5.6.3 | batch | 8 | 64 | 64 | 0 | 162.4 | 37 | 123 | 123 |
| JMeter 5.6.3 | batch | 32 | 64 | 64 | 0 | 153.5 | 161 | 245 | 246 |
| JMeter 5.6.3 | single | 8 | 64 | 64 | 0 | 4 | 2221 | 2353 | 2353 |
| JMeter 5.6.3 | single | 32 | 64 | 64 | 0 | 6.7 | 3414 | 5422 | 5429 |
