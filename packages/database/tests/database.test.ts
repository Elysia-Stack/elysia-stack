// ============================================================
// @elysia-stack/database — Tests
// ============================================================

import { describe, test, expect } from 'bun:test'
import { createMemoryStore, createDatabaseModule, DATA_STORE_KEY } from '../src/index.js'
import type { DataStore } from '../src/index.js'

// ─── Memory Store Unit Tests ────────────────────────────────

describe('createMemoryStore', () => {
  let store: DataStore

  function setup() {
    store = createMemoryStore()
  }

  test('get returns undefined for missing key', () => {
    setup()
    expect(store.get('users', '999')).toBeUndefined()
  })

  test('set and get', () => {
    setup()
    store.set('users', '1', { name: 'Alice' })
    expect(store.get('users', '1')).toEqual({ name: 'Alice' })
  })

  test('getAll returns all items in collection', () => {
    setup()
    store.set('users', '1', { name: 'Alice' })
    store.set('users', '2', { name: 'Bob' })
    const all = store.getAll<{ name: string }>('users')
    expect(all).toHaveLength(2)
    expect(all.map(u => u.name).sort()).toEqual(['Alice', 'Bob'])
  })

  test('getAll returns empty array for missing collection', () => {
    setup()
    expect(store.getAll('nonexistent')).toEqual([])
  })

  test('delete removes item', () => {
    setup()
    store.set('users', '1', { name: 'Alice' })
    expect(store.delete('users', '1')).toBe(true)
    expect(store.get('users', '1')).toBeUndefined()
  })

  test('delete returns false for missing item', () => {
    setup()
    expect(store.delete('users', '999')).toBe(false)
  })

  test('clear removes all data', () => {
    setup()
    store.set('users', '1', { name: 'Alice' })
    store.set('posts', '1', { title: 'Hello' })
    store.clear()
    expect(store.getAll('users')).toEqual([])
    expect(store.getAll('posts')).toEqual([])
  })

  test('collections are isolated', () => {
    setup()
    store.set('users', '1', { name: 'Alice' })
    store.set('posts', '1', { title: 'Hello' })
    expect(store.get('users', '1')).toEqual({ name: 'Alice' })
    expect(store.get('posts', '1')).toEqual({ title: 'Hello' })
  })
})

// ─── Module Factory Tests ───────────────────────────────────

describe('createDatabaseModule', () => {
  test('creates module with correct name', () => {
    const mod = createDatabaseModule()
    expect(mod.name).toBe('database')
  })

  test('creates module with provider', () => {
    const mod = createDatabaseModule()
    expect(mod.providers).toBeDefined()
    expect(mod.providers?.length).toBe(1)
    expect(mod.providers?.[0]?.key).toBe(DATA_STORE_KEY)
  })

  test('has lifecycle hooks', () => {
    const mod = createDatabaseModule()
    expect(mod.onInit).toBeDefined()
    expect(mod.onClose).toBeDefined()
  })

  test('seed data is applied during factory execution', async () => {
    const mod = createDatabaseModule({
      seed: {
        users: {
          '1': { id: '1', name: 'Seeded' },
        },
      },
    })

    // Execute the factory directly to verify seed
    const provider = mod.providers?.[0]
    expect(provider?.useAsyncFactory).toBeDefined()
    const store = await provider!.useAsyncFactory!() as DataStore
    expect(store.get('users', '1')).toEqual({ id: '1', name: 'Seeded' })
  })
})
