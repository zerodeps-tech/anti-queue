# Benchmark Report

## SLA (p99 API ≤ 50ms)
| Service | apiP99ms | apiAvgMs | apiMaxMs | slaOK |
|---|---|---|---|---|
| ingest | 44 | 9.046 | 158 | true |
| rabbit | 23 | 5.274 | 136 | true |
| valkey | 46 | 12.134 | 150 | true |
| wal | 14 | 2.238 | 110 | true |

## Durable Ingestion Latency (ms)
| Service | durableP99ms | durableAvgMs | durableMaxMs |
|---|---|---|---|
| ingest | 44 | 8.983 | 158 |
| rabbit | 22 | 4.948 | 136 |
| valkey | 45 | 11.952 | 150 |
| wal | 14 | 2.171 | 106 |

## Commit to Main DB
| Service | commitP99Ms | commitAvgMs | commitMaxMs | commitRpsAvg | commitRowsTotal |
|---|---|---|---|---|---|
| ingest | 12366 | 11726.054 | 12463 | 16.332 | 165293 |
| rabbit | 12390 | 5526.582 | 12449 | 16.173 | 163171 |
| valkey | 12381 | 11337.11 | 12493 | 16.271 | 165346 |
| wal | 12369 | 9884.57 | 12463 | 16.326 | 163676 |

## Backlog Dynamics
| Service | backlogMax | backlogStartS | backlogPeakS | backlogZeroS | growthRateItemsS | drainRateItemsS |
|---|---|---|---|---|---|---|
| ingest | 49988 | 66 | 399 | 537 | 149.363 | 362.232 |
| rabbit | 88256 | 75 | 410 | 763 | 262.949 | 250.017 |
| valkey | 49695 | 62 | 395 | 547 | 148.486 | 326.941 |
| wal | 46939 | 66 | 396 | 529 | 141.482 | 352.925 |

## Backlog Extra Timings & AUC
| Service | timeToPeakS | timeToHalfPeakS | timeToDrainS | lowWatermarkS | timeToLowWatermarkS | backlogAUCItemsXS | backlogDelayPeakS |
|---|---|---|---|---|---|---|---|
| ingest | 333 | 77 | 138 | 529 | 130 | 9975196 | 99.976 |
| rabbit | 335 | 184 | 353 | 749 | 339 | 26943082.5 | 176.512 |
| valkey | 333 | 77 | 152 | 535 | 140 | 9911582 | 99.39 |
| wal | 330 | 77 | 133 | 524 | 128 | 5938409 | 93.878 |

## Load Results (autocannon)
| Service | loadResultsTotal |
|---|---|
| ingest | 165144 |
| rabbit | 165207 |
| valkey | 165204 |
| wal | 165347 |

## Efficiency & Normalization
| Service | drainEfficiency | backlogPeakPer10k | backlogAUCPer10k |
|---|---|---|---|
| ingest | 0.724 | 3024.206 | 603485.689 |
| rabbit | 0.5 | 5408.804 | 1651217.588 |
| valkey | 0.654 | 3005.516 | 599444.922 |
| wal | 0.706 | 2867.8 | 362814.89 |

## Tail Indices (p99/p50)
| Service | apiP50ms | apiTailIndex | durableP50ms | durableTailIndex | commitP50ms | commitTailIndex |
|---|---|---|---|---|---|---|
| ingest | 7 | 6.286 | 7 | 6.286 | 12231 | 1.011 |
| rabbit | 4 | 5.75 | 4 | 5.5 | 3969 | 3.122 |
| valkey | 11 | 4.182 | 11 | 4.091 | 12230 | 1.012 |
| wal | 1 | 14 | 1 | 14 | 12221 | 1.012 |

## Commit RPS Stability
| Service | commitRpsAvg | commitRPSMin | commitRPSMax | commitRPSCV |
|---|---|---|---|---|
| ingest | 16.332 | 16.126 | 16.404 | 0.003 |
| rabbit | 16.173 | 10.204 | 16.393 | 0.035 |
| valkey | 16.271 | 12.346 | 16.383 | 0.026 |
| wal | 16.326 | 15.538 | 16.391 | 0.004 |

## Containers — Network
| Service | container | rxMB | txMB | rxMBs | txMBs |
|---|---|---|---|---|---|
| ingest | ingest-api-ingest-1 | 501.417 | 525.39 | 0.651 | 0.682 |
| ingest | ingest-postgres-ingest-1 | 495.492 | 499.792 | 0.643 | 0.649 |
| rabbit | rabbit-rabbitmq-1 | 480.61 | 482.266 | 0.628 | 0.63 |
| valkey | valkey-api-valkey-1 | 480.511 | 509.082 | 0.624 | 0.661 |
| rabbit | rabbit-api-rabbit-1 | 478.4 | 514.303 | 0.625 | 0.672 |
| valkey | valkey-valkey-1 | 476.152 | 478.883 | 0.618 | 0.622 |
| wal | wal-api-wal-1 | 475.29 | 41.353 | 0.62 | 0.054 |
| rabbit | rabbit-worker-rabbit-1 | 472.778 | 464.251 | 0.618 | 0.607 |
| valkey | valkey-postgres-main-1 | 471.065 | 1.043 | 0.612 | 0.001 |
| ingest | ingest-postgres-main-1 | 468.197 | 1.035 | 0.608 | 0.001 |
| valkey | valkey-worker-valkey-1 | 466.281 | 471.076 | 0.606 | 0.612 |
| ingest | ingest-worker-ingest-1 | 465.794 | 471.216 | 0.605 | 0.612 |
| wal | wal-postgres-main-1 | 464.653 | 1.137 | 0.606 | 0.001 |
| rabbit | rabbit-postgres-main-1 | 463.602 | 1.535 | 0.606 | 0.002 |
| wal | wal-worker-wal-1 | 1.084 | 457.431 | 0.001 | 0.596 |

## Containers — Top CPU
| Service | container | cpuAvg | cpuMax | p95 | p99 |
|---|---|---|---|---|---|
| rabbit | rabbit-rabbitmq-1 | 19.388 | 100.143 | 58.58 | 75.15 |
| wal | wal-worker-wal-1 | 16.232 | 68.493 | 49.863 | 59.359 |
| ingest | ingest-postgres-ingest-1 | 8.726 | 32.295 | 22.065 | 27.784 |
| rabbit | rabbit-postgres-main-1 | 7.351 | 35.285 | 15.36 | 29.211 |
| ingest | ingest-postgres-main-1 | 6.978 | 40.097 | 21.742 | 36.284 |
| wal | wal-postgres-main-1 | 6.774 | 35.496 | 17.349 | 31.967 |
| valkey | valkey-postgres-main-1 | 6.685 | 34.487 | 18.778 | 31.579 |
| ingest | ingest-api-ingest-1 | 4.377 | 21.421 | 13.242 | 15.925 |
| valkey | valkey-api-valkey-1 | 3.767 | 14.496 | 11.009 | 12.953 |
| wal | wal-api-wal-1 | 3.453 | 14.795 | 9.888 | 12.287 |
| rabbit | rabbit-api-rabbit-1 | 3.391 | 13.955 | 9.528 | 13.515 |
| rabbit | rabbit-worker-rabbit-1 | 3.152 | 11.045 | 7.635 | 10.393 |
| valkey | valkey-worker-valkey-1 | 2.167 | 34.773 | 6.645 | 10.795 |
| ingest | ingest-worker-ingest-1 | 2.105 | 11.039 | 6.133 | 10.137 |
| valkey | valkey-valkey-1 | 1.354 | 30.452 | 2.763 | 8.066 |

## Containers — Top Memory
| Service | container | memAvg | memMax | p95 | p99 |
|---|---|---|---|---|---|
| valkey | valkey-postgres-main-1 | 1.179 | 1.766 | 1.74 | 1.765 |
| wal | wal-postgres-main-1 | 1.14 | 1.692 | 1.672 | 1.685 |
| ingest | ingest-postgres-main-1 | 1.132 | 1.76 | 1.7 | 1.742 |
| rabbit | rabbit-postgres-main-1 | 1.078 | 1.395 | 1.344 | 1.389 |
| rabbit | rabbit-rabbitmq-1 | 0.837 | 1.336 | 1.246 | 1.315 |
| ingest | ingest-postgres-ingest-1 | 0.68 | 0.907 | 0.864 | 0.905 |
| wal | wal-api-wal-1 | 0.43 | 0.818 | 0.802 | 0.817 |
| rabbit | rabbit-worker-rabbit-1 | 0.393 | 0.464 | 0.456 | 0.461 |
| valkey | valkey-worker-valkey-1 | 0.364 | 0.505 | 0.493 | 0.497 |
| wal | wal-worker-wal-1 | 0.363 | 0.669 | 0.65 | 0.668 |
| ingest | ingest-worker-ingest-1 | 0.325 | 0.514 | 0.479 | 0.508 |
| ingest | ingest-api-ingest-1 | 0.31 | 0.34 | 0.34 | 0.34 |
| rabbit | rabbit-api-rabbit-1 | 0.286 | 0.312 | 0.309 | 0.311 |
| valkey | valkey-api-valkey-1 | 0.282 | 0.295 | 0.294 | 0.295 |
| valkey | valkey-valkey-1 | 0.275 | 0.695 | 0.679 | 0.69 |

## Summary
- **ingest**: SLA=ok, peak=49988, time_to_peak=333s, drain≈362.232/s, time_to_low≈130s
- **rabbit**: SLA=ok, peak=88256, time_to_peak=335s, drain≈250.017/s, time_to_low≈339s
- **valkey**: SLA=ok, peak=49695, time_to_peak=333s, drain≈326.941/s, time_to_low≈140s
- **wal**: SLA=ok, peak=46939, time_to_peak=330s, drain≈352.925/s, time_to_low≈128s
