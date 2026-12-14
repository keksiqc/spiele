import { describe, expect, it } from 'vitest'
import { nextCategory } from '../server/game/categories'
import { categoryKeys } from '../shared/categories'

describe('room categories', () => {
  it('uses every category before repeating', () => {
    let history: string[] = []
    for (let index = 0; index < categoryKeys.length; index++) {
      const next = nextCategory(history)
      expect(history).not.toContain(next.category)
      history = next.usedCategories
    }
    expect(history).toHaveLength(categoryKeys.length)
    const next = nextCategory(history)
    expect(next.usedCategories).toEqual([next.category])
  })
})
