import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FFmpeg } from '@ffmpeg/ffmpeg'
import { fetchFile, toBlobURL } from '@ffmpeg/util'
import coreURL from '@ffmpeg/core?url'
import wasmURL from '@ffmpeg/core/wasm?url'
import {
  AudioLines, Check, ChevronDown, CircleHelp, Clock3, Download, FileAudio,
  FileVideo, Files, Gauge, HardDrive, Headphones, History, Menu, Music2,
  Play, Plus, RotateCcw, Settings2, Share2, ShieldCheck, Sparkles, Upload,
  Video, X, Zap
} from 'lucide-react'

const FORMATS = {
  audio: [
    { value: 'mp3', label: 'MP3', mime: 'audio/mpeg' },
    { value: 'wav', label: 'WAV', mime: 'audio/wav' },
    { value: 'm4a', label: 'M4A', mime: 'audio/mp4' },
    { value: 'aac', label: 'AAC', mime: 'audio/aac' },
    { value: 'flac', label: 'FLAC', mime: 'audio/flac' },
    { value: 'ogg', label: 'OGG', mime: 'audio/ogg' }
  ],
  video: [
    { value: 'mp4', label: 'MP4', mime: 'video/mp4' },
    { value: 'webm', label: 'WEBM', mime: 'video/webm' },
    { value: 'mov', label: 'MOV', mime: 'video/quicktime' }
  ]
}
const prettyBytes = n => {
  if (!n && n !== 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0, v = n
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v.toFixed(i ? 1 : 0)} ${units[i]}`
}
const cleanName = name => name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'converted'
const isVideo = file => file.type.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v|mpeg|mpg)$/i.test(file.name)
const isAudio = file => file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg|opus|wma)$/i.test(file.name)

export default function App() {
  const [files, setFiles] = useState([])
  const [output, setOutput] = useState('mp3')
  const [quality, setQuality] = useState('192')
  const [mp3SizeMode, setMp3SizeMode] = useState('small')
  const [targetSizeMB, setTargetSizeMB] = useState('3')
  const [mode, setMode] = useState('convert')
  const [status, setStatus] = useState('idle')
  const [progress, setProgress] = useState(0)
  const [message, setMessage] = useState('')
  const [results, setResults] = useState([])
  const [history, setHistory] = useState(() => {
    try { return JSON.parse(localStorage.getItem('jem-converter-history') || '[]') } catch { return [] }
  })
  const [showHistory, setShowHistory] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [engineReady, setEngineReady] = useState(false)
  const [isOnline, setIsOnline] = useState(() => typeof navigator !== 'undefined' ? navigator.onLine : true)
  const [offlineCached, setOfflineCached] = useState(() => localStorage.getItem('jem-offline-ready') === '1')
  const [dragging, setDragging] = useState(false)
  const ffmpegRef = useRef(null)
  const inputRef = useRef(null)
  const cancelRef = useRef(false)

  useEffect(() => { localStorage.setItem('jem-converter-history', JSON.stringify(history.slice(0, 30))) }, [history])

  useEffect(() => {
    const onUp = () => setIsOnline(true)
    const onDown = () => setIsOnline(false)
    window.addEventListener('online', onUp)
    window.addEventListener('offline', onDown)
    return () => { window.removeEventListener('online', onUp); window.removeEventListener('offline', onDown) }
  }, [])

  // Pre-cache FFmpeg core & WASM files into Service Worker cache automatically when online
  useEffect(() => {
    let cancelled = false
    const warmOfflineCache = async () => {
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready
          reg.active?.postMessage({ type: 'CACHE_URLS', urls: ['/', '/index.html', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', coreURL, wasmURL] })
        }
        if ('caches' in window) {
          const cache = await caches.open('jem-converter-offline-v3')
          for (const assetUrl of [coreURL, wasmURL]) {
            const hit = await cache.match(assetUrl)
            if (!hit && navigator.onLine) {
              const res = await fetch(assetUrl)
              if (res.ok) await cache.put(assetUrl, res)
            }
          }
          const hasCore = await cache.match(coreURL)
          const hasWasm = await cache.match(wasmURL)
          if (!cancelled && hasCore && hasWasm) {
            setOfflineCached(true)
            localStorage.setItem('jem-offline-ready', '1')
          }
        }
      } catch (_) {}
    }
    warmOfflineCache()
    return () => { cancelled = true }
  }, [])

  const addFiles = useCallback(list => {
    const accepted = Array.from(list || []).filter(f => isVideo(f) || isAudio(f))
    if (!accepted.length) { setMessage('Choose a supported audio or video file.'); return }
    setFiles(old => [...old, ...accepted.map((file, i) => ({ id: `${Date.now()}-${i}-${Math.random()}`, file }))])
    setResults([])
    setMessage('')
  }, [])

  const loadEngine = async () => {
    if (ffmpegRef.current?.loaded) return ffmpegRef.current
    setStatus('loading')
    setMessage('Loading conversion engine for the first time…')
    const ffmpeg = new FFmpeg()
    ffmpeg.on('log', ({ message }) => {
      if (/error/i.test(message)) setMessage(message.slice(0, 180))
    })
    ffmpeg.on('progress', ({ progress }) => setProgress(Math.max(0, Math.min(99, Math.round(progress * 100)))))
    // The FFmpeg core is bundled with the app and served from this site.
    // Once the service worker has cached these assets, conversion works offline.
    const loadCachedBlobURL = async (assetUrl, mimeType) => {
      if ('caches' in window) {
        const cache = await caches.open('jem-converter-offline-v3')
        const cached = await cache.match(assetUrl)
        if (cached) {
          const buf = await cached.arrayBuffer()
          return URL.createObjectURL(new Blob([buf], { type: mimeType }))
        }
        const res = await fetch(assetUrl)
        if (res.ok) {
          await cache.put(assetUrl, res.clone())
          const buf = await res.arrayBuffer()
          return URL.createObjectURL(new Blob([buf], { type: mimeType }))
        }
      }
      return await toBlobURL(assetUrl, mimeType)
    }
    await ffmpeg.load({
      coreURL: await loadCachedBlobURL(coreURL, 'text/javascript'),
      wasmURL: await loadCachedBlobURL(wasmURL, 'application/wasm')
    })
    ffmpegRef.current = ffmpeg
    setEngineReady(true)
    setOfflineCached(true)
    localStorage.setItem('jem-offline-ready', '1')
    return ffmpeg
  }

  const getMediaDuration = file => new Promise((resolve, reject) => {
    const media = document.createElement(isVideo(file) ? 'video' : 'audio')
    const url = URL.createObjectURL(file)
    media.preload = 'metadata'
    media.onloadedmetadata = () => {
      const duration = media.duration
      URL.revokeObjectURL(url)
      if (Number.isFinite(duration) && duration > 0) resolve(duration)
      else reject(new Error('Could not read media duration.'))
    }
    media.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read media duration in this browser.'))
    }
    media.src = url
  })

  const convertOne = async (ffmpeg, file, target, index, total) => {
    const ext = file.name.split('.').pop()?.toLowerCase() || 'bin'
    const inputName = `input_${index}.${ext}`
    const outputName = `${cleanName(file.name)}.${target}`
    await ffmpeg.writeFile(inputName, await fetchFile(file))
    let args = ['-i', inputName, '-y']
    if (FORMATS.audio.some(f => f.value === target)) {
      if (target === 'mp3') {
        let bitrate = Number(quality)
        if (mp3SizeMode === 'small' || mp3SizeMode === 'custom') {
          const duration = await getMediaDuration(file)
          const wantedMB = mp3SizeMode === 'small' ? 3 : Math.max(0.25, Number(targetSizeMB) || 3)
          // Leave a little room for MP3/container overhead so the result is more likely
          // to stay under the requested size. Very short clips may still need a higher bitrate.
          bitrate = Math.floor((wantedMB * 8192 * 0.92) / duration)
          bitrate = Math.max(24, Math.min(320, bitrate))
          setMessage(`Target MP3 size: about ${wantedMB} MB · Using ${bitrate} kbps`)
        }
        args.push('-vn', '-codec:a', 'libmp3lame', '-b:a', `${bitrate}k`)
      }
      else if (target === 'wav') args.push('-vn', '-codec:a', 'pcm_s16le')
      else if (target === 'm4a') args.push('-vn', '-codec:a', 'aac', '-b:a', `${quality}k`)
      else if (target === 'aac') args.push('-vn', '-codec:a', 'aac', '-b:a', `${quality}k`, '-f', 'adts')
      else if (target === 'flac') args.push('-vn', '-codec:a', 'flac')
      else if (target === 'ogg') args.push('-vn', '-codec:a', 'libvorbis', '-q:a', '5')
    } else {
      if (target === 'mp4') args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', mode === 'compress' ? '30' : '23', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart')
      if (target === 'webm') args.push('-c:v', 'libvpx', '-crf', '32', '-b:v', '0', '-c:a', 'libopus')
      if (target === 'mov') args.push('-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'aac')
    }
    args.push(outputName)
    const code = await ffmpeg.exec(args)
    if (code !== 0) throw new Error(`Could not convert ${file.name}. The selected codec may not be supported by this browser build.`)
    const data = await ffmpeg.readFile(outputName)
    const mime = [...FORMATS.audio, ...FORMATS.video].find(f => f.value === target)?.mime || 'application/octet-stream'
    const blob = new Blob([data.buffer], { type: mime })
    await ffmpeg.deleteFile(inputName).catch(() => {})
    await ffmpeg.deleteFile(outputName).catch(() => {})
    return { id: `${Date.now()}-${index}`, name: outputName, blob, url: URL.createObjectURL(blob), size: blob.size, source: file.name, type: mime }
  }

  const startConversion = async () => {
    if (!files.length || status === 'converting') return
    cancelRef.current = false
    setResults([])
    setProgress(0)
    try {
      const ffmpeg = await loadEngine()
      setStatus('converting')
      setMessage('Converting on this device. Keep this tab open.')
      const made = []
      for (let i = 0; i < files.length; i++) {
        if (cancelRef.current) break
        setMessage(`Converting ${i + 1} of ${files.length}: ${files[i].file.name}`)
        const result = await convertOne(ffmpeg, files[i].file, output, i, files.length)
        made.push(result)
        setResults([...made])
        setProgress(Math.round(((i + 1) / files.length) * 100))
        setHistory(h => [{ name: result.name, source: result.source, size: result.size, date: new Date().toISOString() }, ...h].slice(0, 30))
      }
      setStatus('done')
      setMessage(cancelRef.current ? 'Conversion stopped. Completed files are ready below.' : `Finished — ${made.length} file${made.length === 1 ? '' : 's'} converted.`)
    } catch (err) {
      console.error(err)
      setStatus('error')
      setMessage(err?.message || 'Conversion failed. Try a smaller file or another output format.')
    }
  }

  const download = result => {
    const a = document.createElement('a')
    a.href = result.url
    a.download = result.name
    document.body.appendChild(a); a.click(); a.remove()
  }
  const share = async result => {
    const file = new File([result.blob], result.name, { type: result.type })
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: result.name })
      else download(result)
    } catch (e) { if (e.name !== 'AbortError') download(result) }
  }
  const reset = () => {
    results.forEach(r => URL.revokeObjectURL(r.url))
    setFiles([]); setResults([]); setProgress(0); setStatus('idle'); setMessage('')
    if (inputRef.current) inputRef.current.value = ''
  }
  const canConvert = files.length > 0 && status !== 'loading' && status !== 'converting'
  const sourceKinds = useMemo(() => [...new Set(files.map(x => isVideo(x.file) ? 'video' : 'audio'))], [files])

  return <div className="app-shell">
    <header className="topbar">
      <a className="brand" href="#" aria-label="Jem All Converter home">
        <span className="brand-mark"><img src="/icon.svg" alt="" width="39" height="39" style={{borderRadius: '11px', display: 'block'}}/></span>
        <span><b>Jem</b> All Converter<small>VIDEO • AUDIO • ALL IN ONE</small></span>
      </a>
      <div className="top-actions">
        <span className={`offline-pill ${offlineCached ? 'ready' : ''}`} title={offlineCached ? 'Ready to work 100% offline' : 'Connect once to cache offline engine'}>
          <span className="dot-sm"/>{!isOnline ? 'Offline Mode' : (offlineCached ? 'Offline Ready' : 'Online')}
        </span>
        <button className="icon-btn" onClick={() => setShowHistory(v => !v)} aria-label="History"><History size={19}/></button>
        <button className="icon-btn" onClick={() => setShowSettings(v => !v)} aria-label="Settings"><Settings2 size={19}/></button>
      </div>
    </header>

    <main>
      <section className="hero">
        <div className="eyebrow"><Sparkles size={14}/> SIMPLE. FAST. PRIVATE.</div>
        <h1>Convert anything.<br/><span>Keep every moment.</span></h1>
        <p>Turn videos into music, change audio formats, and compress videos — right in your browser.</p>
        <div className="trust"><span><ShieldCheck size={15}/> Files stay on your device</span><span><Zap size={15}/> No account needed</span></div>
      </section>

      <section className="workspace">
        <div className="section-heading"><div><span className="step">01</span><h2>Add your files</h2></div><span className="muted">MP4, MOV, MP3, WAV & more</span></div>
        <div className={`dropzone ${dragging ? 'dragging' : ''}`} onDragOver={e => {e.preventDefault();setDragging(true)}} onDragLeave={() => setDragging(false)} onDrop={e => {e.preventDefault();setDragging(false);addFiles(e.dataTransfer.files)}}>
          <input ref={inputRef} type="file" multiple accept="audio/*,video/*,.mp4,.mov,.mkv,.webm,.avi,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus" onChange={e => addFiles(e.target.files)}/>
          <div className="upload-icon"><Upload size={25}/></div>
          <h3>Drop files here</h3>
          <p>or choose from your device</p>
          <button className="primary small" onClick={() => inputRef.current?.click()}><Plus size={16}/> Choose files</button>
          <small>Multiple files supported • Your files are not uploaded</small>
        </div>

        {files.length > 0 && <div className="file-list">
          <div className="list-head"><b>{files.length} file{files.length === 1 ? '' : 's'} selected</b><button className="text-btn" onClick={() => setFiles([])}>Clear all</button></div>
          {files.map(item => <div className="file-row" key={item.id}>
            <span className="file-icon">{isVideo(item.file) ? <FileVideo size={19}/> : <FileAudio size={19}/>}</span>
            <span className="file-meta"><b>{item.file.name}</b><small>{prettyBytes(item.file.size)} · {isVideo(item.file) ? 'Video' : 'Audio'}</small></span>
            <button className="remove-btn" onClick={() => setFiles(f => f.filter(x => x.id !== item.id))} aria-label="Remove file"><X size={17}/></button>
          </div>)}
        </div>}

        <div className="section-heading output-heading"><div><span className="step">02</span><h2>Choose output</h2></div></div>
        <div className="format-tabs">
          <button className={FORMATS.audio.some(f => f.value === output) ? 'active' : ''} onClick={() => setOutput('mp3')}><Music2 size={17}/> Audio</button>
          <button className={FORMATS.video.some(f => f.value === output) ? 'active' : ''} onClick={() => setOutput('mp4')}><Video size={17}/> Video</button>
        </div>
        <div className="format-grid">
          {(FORMATS.audio.some(f => f.value === output) ? FORMATS.audio : FORMATS.video).map(f => <button key={f.value} className={`format-option ${output === f.value ? 'selected' : ''}`} onClick={() => setOutput(f.value)}><span>{f.label}</span>{output === f.value && <Check size={16}/>}</button>)}
        </div>

        {FORMATS.audio.some(f => f.value === output) && <>
          {output === 'mp3' && <div className="quality-row">
            <label htmlFor="mp3-size-mode">MP3 file size</label>
            <select id="mp3-size-mode" value={mp3SizeMode} onChange={e => setMp3SizeMode(e.target.value)}>
              <option value="small">Small size · Aim for 3 MB or less</option>
              <option value="quality">Choose audio quality</option>
              <option value="custom">Custom target size</option>
            </select>
          </div>}
          {output === 'mp3' && mp3SizeMode === 'custom' && <div className="quality-row">
            <label htmlFor="target-size">Target size (MB)</label>
            <input id="target-size" type="number" min="0.25" max="500" step="0.25" value={targetSizeMB} onChange={e => setTargetSizeMB(e.target.value)} />
          </div>}
          {(output !== 'mp3' || mp3SizeMode === 'quality') && <div className="quality-row">
            <label htmlFor="quality">Audio quality</label>
            <select id="quality" value={quality} onChange={e => setQuality(e.target.value)}>
              <option value="128">128 kbps · Smaller file</option><option value="192">192 kbps · Recommended</option><option value="256">256 kbps · High quality</option><option value="320">320 kbps · Maximum MP3</option>
            </select>
          </div>}
        </>}
        <div className="quality-row">
          <label htmlFor="mode">Conversion mode</label>
          <select id="mode" value={mode} onChange={e => setMode(e.target.value)}>
            <option value="convert">Standard conversion</option><option value="compress">Compress video (smaller file)</option>
          </select>
        </div>

        <button className="secondary full offline-ready-btn" disabled={status === 'loading' || status === 'converting' || engineReady} onClick={async () => {
          try { await loadEngine(); setStatus('idle'); setProgress(0); setMessage('Offline engine is ready. Open this app once while online, then it can convert files offline on this device.') }
          catch (err) { setStatus('error'); setMessage(err?.message || 'Could not prepare offline conversion.') }
        }}>
          <HardDrive size={16}/> {engineReady || offlineCached ? 'Offline engine ready (Works without internet)' : 'Prepare for offline use'}
        </button>
        <button className="primary convert-btn" disabled={!canConvert} onClick={startConversion}>
          {status === 'loading' || status === 'converting' ? <><span className="spinner"/> {status === 'loading' ? 'Preparing engine…' : 'Converting…'}</> : <><Zap size={18}/> Convert {files.length ? `${files.length} file${files.length === 1 ? '' : 's'}` : 'files'} to {output.toUpperCase()}</>}
        </button>
        {(status === 'loading' || status === 'converting') && <button className="text-btn stop-btn" onClick={() => {cancelRef.current = true}}>Stop after current file</button>}
        {message && <div className={`status-message ${status === 'error' ? 'error' : ''}`}>{message}</div>}
        {(status === 'loading' || status === 'converting' || status === 'done') && <div className="progress-wrap"><div className="progress-label"><span>{status === 'done' ? 'Completed' : 'Progress'}</span><b>{progress}%</b></div><div className="progress-track"><div style={{width: `${progress}%`}}/></div></div>}
      </section>

      {results.length > 0 && <section className="results">
        <div className="section-heading"><div><span className="step success-step"><Check size={14}/></span><h2>Your converted files</h2></div></div>
        {results.map(r => <div className="result-row" key={r.id}>
          <span className="result-icon"><FileAudio size={20}/></span><span className="file-meta"><b>{r.name}</b><small>{prettyBytes(r.size)} · Ready to save</small></span>
          <button className="icon-btn result-action" onClick={() => share(r)} aria-label="Share"><Share2 size={18}/></button>
          <button className="download-btn" onClick={() => download(r)}><Download size={16}/> Save</button>
        </div>)}
        <button className="secondary full" onClick={reset}><RotateCcw size={16}/> Start a new conversion</button>
      </section>}

      <section className="feature-grid">
        <div className="feature"><span><ShieldCheck/></span><b>Private by design</b><p>Conversion happens locally in your browser. Files are not sent to our server.</p></div>
        <div className="feature"><span><Files/></span><b>Batch conversion</b><p>Add multiple files and convert them one after another.</p></div>
        <div className="feature"><span><Gauge/></span><b>Quality control</b><p>Choose audio bitrate and a smaller video output mode.</p></div>
      </section>
      <footer><div className="footer-brand">Jem All Converter</div><p>Made for your media. Your files stay yours.</p><small>Conversion runs on your device. Large files may need more memory and time.</small></footer>
    </main>

    {showHistory && <div className="drawer-backdrop" onClick={() => setShowHistory(false)}><aside className="drawer" onClick={e => e.stopPropagation()}><div className="drawer-title"><h2><Clock3 size={19}/> Recent conversions</h2><button className="icon-btn" onClick={() => setShowHistory(false)}><X/></button></div>{history.length ? history.map((h,i) => <div className="history-item" key={i}><b>{h.name}</b><small>{h.source} · {prettyBytes(h.size)}</small><small>{new Date(h.date).toLocaleString()}</small></div>) : <p className="muted">No conversions yet.</p>}<button className="text-btn" onClick={() => setHistory([])}>Clear history</button></aside></div>}
    {showSettings && <div className="drawer-backdrop" onClick={() => setShowSettings(false)}><aside className="drawer" onClick={e => e.stopPropagation()}><div className="drawer-title"><h2><Settings2 size={19}/> Settings & help</h2><button className="icon-btn" onClick={() => setShowSettings(false)}><X/></button></div><div className="help-block"><ShieldCheck/><div><b>Privacy</b><p>Your selected media is processed locally in this browser tab. The conversion engine is bundled locally and cached in your browser so you can convert files 100% offline without internet.</p></div></div><div className="help-block"><CircleHelp/><div><b>Supported files</b><p>Common audio and video files are accepted. Codec support depends on the bundled FFmpeg build.</p></div></div><div className="help-block"><HardDrive/><div><b>Mobile tip</b><p>For best results on iPhone, use shorter clips and keep this tab open. Save the converted file to Files when prompted.</p></div></div><div className="engine-state"><span className={engineReady ? 'dot ready' : 'dot'}/>{engineReady ? 'Conversion engine loaded' : 'Conversion engine loads when needed'}</div></aside></div>}
  </div>
}