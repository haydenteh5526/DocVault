// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { setDocBotWorking, useDocBotWorking } from './docbotWorking'

afterEach(() => setDocBotWorking(false))

describe('DocBot working', () => {
  it('tells every reader when DocBot starts and stops writing', () => {
    const { result } = renderHook(() => useDocBotWorking())
    expect(result.current).toBe(false)
    act(() => setDocBotWorking(true))
    expect(result.current).toBe(true)
    act(() => setDocBotWorking(false))
    expect(result.current).toBe(false)
  })
})
