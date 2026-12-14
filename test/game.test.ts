import { describe, expect, it } from 'vitest'
import { categoryEntries, categoryKeys, localizeCategory } from '../shared/categories'
import { createRoomId, MAX_INPUT_LENGTH, normalizeRoomId, parseClientMessage, parseServerMessage } from '../shared/game'

describe('game protocol', () => {
  it('normalizes valid room ids and rejects unsafe values', () => {
    expect(normalizeRoomId(' ab12 ')).toBe('AB12')
    expect(normalizeRoomId('abc')).toBeNull()
    expect(normalizeRoomId('room id')).toBeNull()
    const generated = createRoomId()
    expect(generated).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    expect(normalizeRoomId(generated)).toBe(generated)
  })

  it('parses and bounds submitted answers', () => {
    const answer = 'a'.repeat(MAX_INPUT_LENGTH)
    expect(parseClientMessage({ type: 'reveal', roundId: 'round-1', value: `${answer}b` })).toEqual({
      type: 'reveal',
      roundId: 'round-1',
      value: answer,
    })
    expect(parseClientMessage({ type: 'reveal', roundId: 'round-1' })).toBeNull()
    expect(parseClientMessage({ type: 'reveal', value: 'Hallo' })).toBeNull()
    expect(parseClientMessage({ type: 'playerInput', value: 'Hallo' })).toBeNull()
    expect(parseClientMessage({ type: 'streak', value: 3.9 })).toEqual({
      type: 'streak',
      value: 3,
    })
    expect(parseClientMessage({ type: 'unknown' })).toBeNull()
    expect(parseClientMessage({ type: 'constructor' })).toBeNull()
  })

  it('requires a round ID and a valid result to resolve a round', () => {
    const command = { type: 'resolveRound', roundId: 'round-1', result: 'wrong' }
    expect(parseClientMessage(command)).toEqual(command)
    expect(parseClientMessage({ ...command, roundId: undefined })).toBeNull()
    expect(parseClientMessage({ ...command, result: 'skip' })).toBeNull()
    expect(parseClientMessage({ type: 'newCategory', roundId: 'round-1' })).toEqual({ type: 'newCategory', roundId: 'round-1' })
  })

  it('accepts server messages with the expected shape', () => {
    expect(parseServerMessage({ type: 'newCategory', roundId: 'round-1', value: 'Tiere' })).toEqual({
      type: 'newCategory',
      roundId: 'round-1',
      value: 'Tiere',
    })
    expect(parseServerMessage({ type: 'streak', value: 12 })).toEqual({
      type: 'streak',
      value: 5,
    })
    expect(parseServerMessage({ type: 'peerRevealed' })).toEqual({
      type: 'peerRevealed',
    })
    expect(parseServerMessage({ type: 'allRevealed', value: '' })).toEqual({
      type: 'allRevealed',
      value: '',
    })
    expect(parseServerMessage({ type: 'allRevealed' })).toBeNull()
    expect(parseServerMessage({ type: 'streak', value: 2, initial: true })).toEqual({ type: 'streak', value: 2, initial: true })
    expect(parseServerMessage({ type: 'error', value: 'roomFull' })).toEqual({ type: 'error', value: 'roomFull' })
    expect(parseServerMessage({ type: 'error', value: 'invalidCode' })).toBeNull()
  })
})

describe('category localization', () => {
  it('translates known keys and falls back to the key otherwise', () => {
    expect(localizeCategory('Tiere', 'en')).toBe('Animals')
    expect(localizeCategory('Tiere', 'es')).toBe('Animales')
    expect(localizeCategory('Tiere', 'de')).toBe('Tiere')
    expect(localizeCategory('Unbekannt', 'en')).toBe('Unbekannt')
  })

  it('has an English and Spanish name for every category', () => {
    for (const entry of categoryEntries) {
      expect(entry.en.trim().length, entry.de).toBeGreaterThan(0)
      expect(entry.es.trim().length, entry.de).toBeGreaterThan(0)
    }
    expect(new Set(categoryKeys).size).toBe(categoryKeys.length)
  })
})
