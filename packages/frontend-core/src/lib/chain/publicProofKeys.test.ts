import { describe, expect, it } from 'vitest'

import { CLEX_CHAIN_LOG_KEY, CLEX_CHAIN_WITNESS_KEYS, CLEX_ROOT_LOG_KEY } from './publicProofKeys'

describe('committed Clex chain verifier keys', () => {
  it('pins the Clex and root logs with all three abhnv witnesses', () => {
    expect(CLEX_CHAIN_LOG_KEY).toBe(
      'proof.abhnv.in/app/clex-chain+2b467837+AdeMOiTC23icHHldhWZc0V31CrnxPPxJOjr8KQxN91Bb',
    )
    expect(CLEX_ROOT_LOG_KEY).toBe(
      'proof.abhnv.in/root+85b8e1f2+Ac4AFI6NEIQIlEsS5iSxYV5j5EJUVCg4R88POAU8fOSY',
    )
    expect(CLEX_CHAIN_WITNESS_KEYS).toEqual([
      'witness-1.abhnv.in+6950346b+BO2cqQUAk7PQLn7fCrdkujw6wD5yRG2nxRxWTqNUIbvk',
      'witness-2.abhnv.in+43288bd5+BFSgYdsVtDrElEXzf+RmGbl7ClVBgh7aEt8TeT+P5Tp2',
      'witness-3.abhnv.in+50bf7adc+BJLwxtjPpzU+huckJpYW5qy+5+WhWpbVB/FRBg7/zRk0',
    ])
  })
})
