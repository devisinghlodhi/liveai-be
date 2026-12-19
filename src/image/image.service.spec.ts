import { describe, expect, it } from 'vitest';
import { subjectWords } from './image.service.js';

describe('subjectWords', () => {
  it('keeps what a picture is of, not how it looks', () => {
    expect(subjectWords('whole round pizza top view')).toEqual(['pizza']);
    expect(subjectWords('Taj Mahal, Agra')).toEqual(['taj', 'mahal', 'agra']);
    expect(subjectWords('diagram of the human heart')).toEqual(['human', 'heart']);
  });
});
