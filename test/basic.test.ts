// Simple test file for claude-edit project

import { describe, it, expect } from 'bun:test'

describe('Basic Math Operations', () => {
  it('should add two numbers correctly', () => {
    expect(2 + 2).toBe(4)
  })

  it('should subtract two numbers correctly', () => {
    expect(10 - 5).toBe(5)
  })

  it('should multiply two numbers correctly', () => {
    expect(3 * 4).toBe(12)
  })

  it('should divide two numbers correctly', () => {
    expect(20 / 4).toBe(5)
  })
})

describe('String Operations', () => {
  it('should concatenate strings', () => {
    expect('hello' + ' ' + 'world').toBe('hello world')
  })

  it('should get string length', () => {
    expect('test'.length).toBe(4)
  })
})

describe('Array Operations', () => {
  it('should push items to array', () => {
    const arr = [1, 2, 3]
    arr.push(4)
    expect(arr).toEqual([1, 2, 3, 4])
  })

  it('should filter array items', () => {
    const arr = [1, 2, 3, 4, 5]
    const even = arr.filter(x => x % 2 === 0)
    expect(even).toEqual([2, 4])
  })
})