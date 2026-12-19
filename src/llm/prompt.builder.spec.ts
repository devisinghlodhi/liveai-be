import { PromptBuilder } from './prompt.builder.js';

describe('PromptBuilder language', () => {
  const b = new PromptBuilder();
  const profile = { level: 'beginner', speed: 1, topicsCovered: '' };
  it('asks for Hindi in Devanagari with English technical terms', () => {
    const p = b.newLesson('What is DNS?', { ...profile, language: 'hi-IN' });
    expect(p).toMatch(/LANGUAGE: Hindi/);
    expect(p).toMatch(/Devanagari/);
  });
  it('asks for Hinglish: spoken text mixes scripts, board text is Roman', () => {
    const p = b.newLesson('How does an API work?', { ...profile, language: 'hi-Latn' });
    expect(p).toMatch(/LANGUAGE: Hinglish/);
    expect(p).toMatch(/narration and say are SPOKEN/);
    expect(p).toMatch(/is ROMAN Hinglish, no Devanagari/);
    expect(p).not.toMatch(/LANGUAGE: Hindi/);
  });
  it('plans Hinglish courses in Roman script', () => {
    const p = b.plan({ topic: 'Docker', depth: 'essentials', classLength: 'standard', level: 'beginner', practice: true, language: 'hi-Latn', focus: [] });
    expect(p).toMatch(/LANGUAGE: Hinglish \(course_start "language":"hi-Latn"\)/);
    expect(p).toMatch(/Roman \(Latin\) script/);
  });
  it('defaults to English', () => {
    expect(b.newLesson('What is DNS?', { ...profile, language: 'en-IN' })).toMatch(/LANGUAGE: English/);
    expect(b.newLesson('What is DNS?', { ...profile, language: 'xx' })).toMatch(/LANGUAGE: English/);
  });
});
