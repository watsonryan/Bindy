'use strict';
// Tiny, original notification sounds. Damped partials with a soft initial
// attack keep transients gentle. No samples or external tools required.
const fs=require('node:fs'), path=require('node:path');
const rate=24000;
const dir=path.join(__dirname,'../src/tones');
fs.mkdirSync(dir,{recursive:true});
for(const [kind,frequency,slide,length,decay] of [
  ['done',805,24,.24,21],['question',570,300,.32,14],
  ['approval',760,-80,.22,17],['failed',395,-180,.35,11]
]) {
  const n=Math.round(length*rate);
  const wav=Buffer.alloc(44+2*n);
  wav.write('RIFF');wav.writeUInt32LE(36+n*2,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(2*rate,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(n*2,40);
  for(let i=0;i<n;i++){
    const t=i/rate, phase=2*Math.PI*t*(frequency+slide*t/(2*length));
    const env=Math.min(1,t/.007,(length-t)/.02)*Math.exp(-decay*t);
    const tone=Math.sin(phase)+.21*Math.sin(phase*2.03)*Math.exp(-12*t)+.11*Math.sin(phase*3.14);
    wav.writeInt16LE(Math.round(env*tone*15600),44+i*2);
  }
  fs.writeFileSync(path.join(dir,kind+'.wav'),wav);
}
