import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, numberWords, planText } from '../lib/text.ts';
import { wav } from '../lib/audio.ts';
import { median } from '../scripts/statistics.mjs';

test('enhanced speech preserves dates, email addresses and precise amounts',()=>{
  const output=normalize('Dr. Patel, September 8, 2026 at 10:30 am. Email hello@example.com. It costs ₹1,250.50 or $0.005.','enhanced');
  assert.match(output,/Doctor Patel/);assert.match(output,/September eighth, twenty twenty-six/);
  assert.match(output,/ten thirty a m/);assert.match(output,/hello at example dot com/);
  assert.match(output,/one thousand two hundred fifty rupees and fifty paise/);
  assert.match(output,/zero point zero zero five dollars/);
});
test('numbers preserve leading decimal zeroes and very large values',()=>{
  assert.equal(numberWords('9007199254740993'),'nine quadrillion seven trillion one hundred ninety-nine billion two hundred fifty-four million seven hundred forty thousand nine hundred ninety-three');
  assert.match(normalize('Value .05 and -0.02 with 12 GB and GPT-3.5.','enhanced'),/zero point zero five/);
  assert.match(normalize('Value .05 and -0.02 with 12 GB and GPT-3.5.','enhanced'),/negative zero point zero two with twelve gigabytes and GPT three point five/);
});
test('enhanced phrase planning starts earlier without losing words',()=>{
  const input='Beyond the garden wall, where the old oak trees whispered in the wind, a little girl discovered a door that nobody else could see, and as she stepped through it she heard the gentle sound of water flowing over the stones beside a narrow path that wound between the tall trees and disappeared into the hills beyond the village.';
  const a=planText(input,'original'),b=planText(input,'enhanced');
  assert.equal(a.chunks.length,1);assert.ok(b.chunks.length>1);assert.ok(b.chunks[0].length<a.chunks[0].length);
  const words=s=>s.toLowerCase().replace(/[^a-z\s]/g,'').replace(/\s+/g,' ').trim();
  assert.equal(words(b.chunks.join(' ')),words(b.text));
});
test('invalid input is rejected before inference',()=>{
  for(const input of ['', '...', 'x'.repeat(180),'word '.repeat(301)])assert.throws(()=>planText(input,'enhanced'));
});
test('normalization retains sentence punctuation around numbers and links',()=>{
  assert.equal(normalize('At 12, visit https://example.com. Thanks!','enhanced'),'At twelve, visit example dot com. Thanks!');
  assert.equal(normalize('It costs $12, thanks.','enhanced'),'It costs twelve dollars, thanks.');
});
test('speech planning preserves quoted questions, contractions, and paragraph pauses',()=>{
  const input='"Are you ready?" I can\'t wait.\n\nLet\'s begin…';
  const plan=planText(input,'enhanced');
  assert.deepEqual(plan.phrases,[
    {text:'"Are you ready?"',boundary:'question'},
    {text:"I can't wait.",boundary:'paragraph'},
    {text:"Let's begin…",boundary:'hesitation'},
  ]);
  assert.ok(plan.text.includes('\n\n'));
});
test('a sentence without a natural pause stays intact within the safe context limit',()=>{
  const sentence='The beautiful little wooden music box reminded her of the quiet summer evenings spent listening to stories beside her grandmother.';
  assert.ok(sentence.length>110);
  assert.deepEqual(planText(sentence,'enhanced').chunks,[sentence]);
});
test('long speech stays bounded without dropping or duplicating words',()=>{
  const sentence='These little words belong together in a flowing sentence '.repeat(15).trim()+'.';
  const plan=planText(sentence,'enhanced');
  assert.ok(plan.chunks.every(c=>c.length<=221));
  const words=s=>s.replace(/[.,]/g,'').replace(/\s+/g,' ').trim();
  assert.equal(words(plan.chunks.join(' ')),words(plan.text));
});
test('float WAV stores real samples and correct lengths',()=>{
  const input=Float32Array.of(-1.2,0,.8);const out=wav(input);const view=new DataView(out);
  assert.equal(out.byteLength,56);assert.equal(view.getUint16(20,true),3);assert.equal(view.getUint32(24,true),24000);
  assert.equal(view.getUint32(40,true),12);assert.equal(view.getFloat32(44,true),input[0]);
});

test('benchmark medians handle odd and even trial counts without mutating input',()=>{
  const input=[7,1,5];assert.equal(median(input),5);assert.deepEqual(input,[7,1,5]);assert.equal(median([6,2]),4);
});
test('live continuations retain open phrasing without changing explicit sentence endings',()=>{
  assert.deepEqual(planText('The morning light','enhanced',true).phrases,[{text:'The morning light,',boundary:'continuation'}]);
  assert.deepEqual(planText('The morning light','enhanced').phrases,[{text:'The morning light.',boundary:'end'}]);
  assert.deepEqual(planText('Ready?','enhanced',true).phrases,[{text:'Ready?',boundary:'question'}]);
});
