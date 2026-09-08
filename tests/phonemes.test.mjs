import test from 'node:test';
import assert from 'node:assert/strict';
import { phonemesWithPunctuation } from '../lib/phonemes.ts';

test('the real browser phonemizer retains questions, clauses, quotes, and ellipses for the model',async()=>{
  const phones=await phonemesWithPunctuation('"Are you ready?" Well, I can\'t wait… Let\'s go!');
  assert.deepEqual(phones.match(/[;:,.!?¡¿—…"«»]/gu),['"','?','"',',','…','!']);
  assert.match(phones,/[ɑɪɛˈ]/u);
  assert.ok(!phones.includes('undefined'));
});
