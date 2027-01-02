import { expect, it } from 'vitest'
import { AnswerText, visibleAnswer } from '../src/answer-text'

it('never emits a partial private block even when every character is a separate event', () => {
  const reasoning: string[] = []
  const answer = new AnswerText((text) => reasoning.push(text))
  expect(answer.push('Before ')).toBe('Before ')
  for (const char of '<ThInK >one<analysis>two</analysis></think><reasoning>three</reasoning>')
    expect(answer.push(char)).toBe('')
  expect(answer.push('after')).toBe('after')
  expect(answer.finish()).toBe('')
  expect(reasoning.join('')).toBe('onetwothree')
})

it('keeps truncated reasoning hidden and does not consume plain comparisons or code', () => {
  expect(visibleAnswer('Visible<thinking>private</thi')).toBe('Visible')
  expect(visibleAnswer('<think>private')).toBe('')
  const text = 'a < b; `<think>x</think>`\n```xml\n<analysis>x</analysis>\n```\n<'
  const answer = new AnswerText()
  expect(Array.from(text, (ch) => answer.push(ch)).join('') + answer.finish()).toBe(text)
  expect(visibleAnswer(text)).toBe(text)
})
