// Four deterministic noise envelopes for visual testing. No external files,
// real stems, live devices, saved projects or private session data.
async () => {
  const files = new Map(), tracks = []
  const settings = [
    ['Drums', 0, 24, -4, 0, 1.5, -2, 2, 32, 8],
    ['Bass', 2, 20, -6, 0, 2.5, -1, -3, 24, 0],
    ['Keys', 0, 24, -8, -.18, -3, 1, 2, 18, 28],
    ['Lead', 5, 16, -3, .07, -2, 3, 1.5, 35, 12]
  ]
  let seed = 7
  for (const [name,start,length,gain,pan,low,mid,high,compress,space] of settings) {
    const n = tracks.length, key = 'gallery' + n
    const buffer = engine.ctx.createBuffer(1, length * 48000, 48000)
    const samples = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < samples.length; ++i) {
      seed = (Math.imul(seed,1664525)+1013904223)>>>0
      const t = i / 48000
      const random = seed / 2147483648 - 1
      last = .88*last + .12*random
      const signal = n===0 ? random : last
      const envelope = n===0 ? .035 + .46*Math.exp(-18*(t%.5)) + .08*Math.exp(-23*(t%.25)) :
        n===1 ? .28 + .4*Math.exp(-4*(t%1)) :
        n===2 ? .15 + .34*Math.exp(-1.5*(t%2)) :
        .6*Math.abs(Math.sin(2.1*t))*(.25+.75*Math.abs(Math.sin(8*t)))
      samples[i] = signal * envelope
    }
    const stats = measure(buffer)
    files.set(key, {name:name+'.wav', raw:await engine.wav(buffer,true).arrayBuffer(), buffer, stats})
    tracks.push({...record(name,key,stats,0,length,start,n),gain,pan,low,mid,high,compress,space,
                 fadeIn:n===2?1.5:.05,fadeOut:n===2?2:.25})
  }
  const session = freshSession('Signal study', 'Test session', tracks)
  validate(session.mix, files)
  install({...session,selection:tracks[2].id,range:[8,16],loop:true},files)
  seek(11.5)
}
