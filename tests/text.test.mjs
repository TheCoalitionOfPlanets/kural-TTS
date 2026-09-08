import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, numberWords, planText } from '../lib/text.ts';
import { wav, median } from '../lib/audio.ts';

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
  const input='Beyond the garden wall, where the old oak trees whispered in the wind, a little girl discovered a door that nobody else could see.';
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
test('float WAV stores real samples and correct lengths',()=>{
  const input=Float32Array.of(-1.2,0,.8);const out=wav(input);const view=new DataView(out);
  assert.equal(out.byteLength,56);assert.equal(view.getUint16(20,true),3);assert.equal(view.getUint32(24,true),24000);
  assert.equal(view.getUint32(40,true),12);assert.equal(view.getFloat32(44,true),input[0]);
});
test('medians handle odd and even trial counts without mutating input',()=>{
  const input=[7,1,5];assert.equal(median(input),5);assert.deepEqual(input,[7,1,5]);assert.equal(median([6,2]),4);
});
