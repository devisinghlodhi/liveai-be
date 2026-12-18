import { PromptBuilder } from './prompt.builder.js';

describe('PromptBuilder language', () => {
  const b = new PromptBuilder();
  const profile = { level: 'beginner', speed: 1, topicsCovered: '' };
  it('asks for Hindi in Devanagari with English technical terms', () => {
    const p = b.newLesson('What is DNS?', { ...profile, language: 'hi-IN' });
    expect(p).toMatch(/LANGUAGE: Hindi/);
    expect(p).toMatch(/Devanagari/);
  });
  it('defaults to English', () => {
    expect(b.newLesson('What is DNS?', { ...profile, language: 'en-IN' })).toMatch(/LANGUAGE: English/);
    expect(b.newLesson('What is DNS?', { ...profile, language: 'xx' })).toMatch(/LANGUAGE: English/);
  });
});
