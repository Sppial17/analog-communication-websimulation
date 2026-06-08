// DOM Elements
const fcSlider = document.getElementById('fc');
const fmSlider = document.getElementById('fm');
const miSlider = document.getElementById('mi');
const noiseSlider = document.getElementById('noise');
const animSpeedSlider = document.getElementById('anim-speed');

const fcVal = document.getElementById('fc-val');
const fmVal = document.getElementById('fm-val');
const miVal = document.getElementById('mi-val');
const noiseVal = document.getElementById('noise-val');
const speedVal = document.getElementById('speed-val');

const modModeSelect = document.getElementById('mod-mode');
const msgShapeSelect = document.getElementById('msg-shape');

const domainTime = document.getElementById('domain-time');
const domainFreq = document.getElementById('domain-freq');
const domainPhase = document.getElementById('domain-phase');
const domainPower = document.getElementById('domain-power');
const domainPolar = document.getElementById('domain-polar');

const showDemodCheckbox = document.getElementById('show-demod');

const audioToggle = document.getElementById('audio-toggle');
const btnToggleAnimation = document.getElementById('btn-toggle-animation');
const btnDownloadChart = document.getElementById('btn-download-chart');
const btnRecordAudio = document.getElementById('btn-record-audio');
const btnShowCircuit = document.getElementById('btn-show-circuit');

const calcPt = document.getElementById('calc-pt');
const calcPc = document.getElementById('calc-pc');
const calcPs = document.getElementById('calc-ps');
const calcEta = document.getElementById('calc-eta');
const calcBw = document.getElementById('calc-bw');
const calcDev = document.getElementById('calc-dev');
const devItem = document.getElementById('dev-item');

const circuitModal = document.getElementById('circuit-modal');
const closeModal = document.getElementById('close-modal');
const modalTitle = document.getElementById('modal-title');
const diagramContainer = document.getElementById('diagram-container');
const diagramDesc = document.getElementById('diagram-desc');

// State
let state = {
    fc: parseFloat(fcSlider.value),
    fm: parseFloat(fmSlider.value),
    m: parseFloat(miSlider.value),
    noise: parseFloat(noiseSlider.value),
    animSpeed: parseFloat(animSpeedSlider.value),
    mode: modModeSelect.value,
    msgShape: msgShapeSelect.value,
    domain: 'time',
    showDemod: showDemodCheckbox.checked,
    isPlaying: false
};

// Update domain from radio buttons
function getDomain() {
    if (domainTime.checked) return 'time';
    if (domainFreq.checked) return 'freq';
    if (domainPhase.checked) return 'phase';
    if (domainPower.checked) return 'power';
    if (domainPolar.checked) return 'polar';
    return 'time';
}
state.domain = getDomain();

// Web Audio API Context
let audioCtx = null;
let carrierOsc = null;
let modulatorOsc = null;
let vsbOsc2 = null; 
let vsbOsc3 = null;
let noiseSource = null;
let mediaRecorder = null;
let recordedChunks = [];
let destNode = null;

// Constants for plotting
const Fs = 4000; 
const duration = 0.1; 
const N = Fs * duration; 
let t = Array.from({length: N}, (_, i) => i / Fs);

// Initialize Plotly
const plotDiv = document.getElementById('plot');

const layoutTemplate = {
    paper_bgcolor: 'transparent',
    plot_bgcolor: 'transparent',
    font: { color: '#94a3b8' },
    margin: { t: 40, b: 40, l: 50, r: 20 },
    xaxis: { gridcolor: 'rgba(255,255,255,0.1)', zerolinecolor: 'rgba(255,255,255,0.2)' },
    yaxis: { gridcolor: 'rgba(255,255,255,0.1)', zerolinecolor: 'rgba(255,255,255,0.2)' },
    showlegend: true,
    legend: { x: 0, y: 1.1, orientation: 'h' }
};

function updateCalculations() {
    let pt = 0, pc = 0, ps = 0, eta = 0, bw = 0, dev = 0;
    
    if (state.mode === 'AM') {
        pc = 1;
        ps = (state.m * state.m) / 2;
        pt = pc + ps;
        eta = (ps / pt) * 100;
        bw = 2 * state.fm;
    } else if (state.mode === 'DSB-SC') {
        pc = 0;
        ps = (state.m * state.m) / 2;
        pt = ps;
        eta = 100;
        bw = 2 * state.fm;
    } else if (state.mode === 'SSB-SC') {
        pc = 0;
        ps = (state.m * state.m) / 4;
        pt = ps;
        eta = 100;
        bw = state.fm;
    } else if (state.mode === 'VSB') {
        let p_usb = (state.m * state.m) / 16;
        let p_lsb = (state.m * state.m) / 64;
        pc = 0.04;
        ps = p_usb + p_lsb;
        pt = pc + ps;
        eta = (ps / pt) * 100;
        bw = state.fm;
    } else if (state.mode === 'FM' || state.mode === 'PM') {
        pt = 1; // Constant envelope power
        let j0 = besselJ(0, state.m);
        pc = j0 * j0;
        ps = pt - pc;
        eta = (ps / pt) * 100;
        
        dev = state.m * state.fm;
        bw = 2 * (state.fm + dev); // Carson's Rule
    }
    
    calcPt.innerText = `${pt.toFixed(2)} W`;
    calcPc.innerText = `${pc.toFixed(2)} W`;
    calcPs.innerText = `${ps.toFixed(2)} W`;
    calcEta.innerText = `${eta.toFixed(1)}%`;
    calcBw.innerText = `${bw.toFixed(0)} Hz`;
    
    if (state.mode === 'FM' || state.mode === 'PM') {
        devItem.style.display = 'flex';
        calcDev.innerText = `${dev.toFixed(0)} Hz`;
    } else {
        devItem.style.display = 'none';
    }
}

function getMessageValue(time, shape, freq, hilbert = false) {
    let phase = 2 * Math.PI * freq * time;
    if (hilbert) phase -= Math.PI / 2; // -90 deg shift for Hilbert approx
    
    if (shape === 'sine') return Math.cos(phase);
    if (shape === 'square') return Math.sign(Math.cos(phase));
    if (shape === 'triangle') {
        let normalizedPhase = (phase / (2 * Math.PI)) % 1;
        if (normalizedPhase < 0) normalizedPhase += 1;
        return 4 * Math.abs(normalizedPhase - 0.5) - 1;
    }
    return Math.cos(phase);
}

function generateData() {
    let y = [];
    let yMessage = [];
    let yDemod = [];
    let I_arr = [];
    let Q_arr = [];
    let msgIntegralArr = [];
    
    let integralSum = 0;
    if (state.msgShape === 'sine') {
        integralSum = Math.sin(2 * Math.PI * state.fm * t[0]) / (2 * Math.PI * state.fm);
    }
    let dt = 1 / Fs;
    
    // Generate AWGN Noise array
    let noiseArr = [];
    for (let i = 0; i < N; i++) {
        let u = 1 - Math.random();
        let v = Math.random();
        let z = Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
        noiseArr.push(z * state.noise);
    }
    
    for (let i = 0; i < N; i++) {
        let msg = state.m * getMessageValue(t[i], state.msgShape, state.fm);
        yMessage.push(msg);
        
        if (state.msgShape !== 'sine') {
            integralSum += msg * dt;
        } else {
            integralSum = Math.sin(2 * Math.PI * state.fm * t[i]) / (2 * Math.PI * state.fm);
        }
        msgIntegralArr.push(integralSum);
        
        let phase_fm = 2 * Math.PI * state.fm * integralSum;
        let phase_pm = msg;
        
        let car_phase = 2 * Math.PI * state.fc * t[i];
        let car_cos = Math.cos(car_phase);
        let car_sin = Math.sin(car_phase);
        
        let sig = 0;
        let I = 0;
        let Q = 0;
        
        if (state.mode === 'AM') {
            sig = (1 + msg) * car_cos;
            I = 1 + msg; Q = 0;
            yDemod.push(Math.abs(sig + noiseArr[i]) - 1); 
        } else if (state.mode === 'DSB-SC') {
            sig = msg * car_cos;
            I = msg; Q = 0;
            yDemod.push((sig + noiseArr[i]) * car_cos * 2); 
        } else if (state.mode === 'SSB-SC') {
            let msg_hilbert = state.m * getMessageValue(t[i], state.msgShape, state.fm, true); 
            sig = msg * car_cos - msg_hilbert * car_sin; 
            I = msg; Q = msg_hilbert;
            yDemod.push((sig + noiseArr[i]) * car_cos * 2);
        } else if (state.mode === 'VSB') {
            let msg_hilbert = state.m * getMessageValue(t[i], state.msgShape, state.fm, true); 
            sig = 0.75 * msg * car_cos - 0.25 * msg_hilbert * car_sin + 0.2 * car_cos;
            I = 0.75 * msg + 0.2; Q = 0.25 * msg_hilbert;
            yDemod.push(((sig + noiseArr[i]) - 0.2) * car_cos * 2); 
        } else if (state.mode === 'FM') {
            sig = Math.cos(car_phase + phase_fm);
            I = Math.cos(phase_fm); Q = Math.sin(phase_fm);
            yDemod.push(msg + noiseArr[i] * 3); // rough discriminator noise
        } else if (state.mode === 'PM') {
            sig = Math.cos(car_phase + phase_pm);
            I = Math.cos(phase_pm); Q = Math.sin(phase_pm);
            yDemod.push(msg + noiseArr[i] * 3);
        }
        
        sig += noiseArr[i];
        y.push(sig);
        
        I_arr.push(I + noiseArr[i]*Math.cos(car_phase)); 
        Q_arr.push(Q - noiseArr[i]*Math.sin(car_phase)); 
    }
    
    if (state.domain === 'time') {
        let traces = [
            { x: t, y: y, type: 'scatter', mode: 'lines', name: 'Modulated Signal', line: { color: '#fbbf24', width: 2 } },
            { x: t, y: yMessage, type: 'scatter', mode: 'lines', name: 'Original Message', line: { color: '#f43f5e', width: 2, dash: 'dot' } }
        ];
        if (state.showDemod) {
            traces.push({ x: t, y: yDemod, type: 'scatter', mode: 'lines', name: 'Demodulated', line: { color: '#10b981', width: 1.5 } });
        }
        return traces;
    } else if (state.domain === 'polar') {
        return [
            { x: I_arr, y: Q_arr, type: 'scatter', mode: 'lines', name: 'I/Q Trajectory', line: { color: '#fbbf24', width: 2 } }
        ];
    } else if (state.domain === 'phase') {
        let yPhase = [];
        for (let i = 0; i < N; i++) {
            if (state.mode === 'AM' || state.mode === 'DSB-SC') {
                yPhase.push(noiseArr[i]);
            } else if (state.mode === 'SSB-SC' || state.mode === 'VSB') {
                yPhase.push((2 * Math.PI * state.fm * t[i] % (2 * Math.PI)) + noiseArr[i]); 
            } else if (state.mode === 'FM') {
                yPhase.push(-2 * Math.PI * state.fm * (msgIntegralArr[i] || 0) + noiseArr[i]); // rough integration approx
            } else if (state.mode === 'PM') {
                yPhase.push(yMessage[i] + noiseArr[i]);
            }
        }
        return [
            { x: t, y: yPhase, type: 'scatter', mode: 'lines', name: 'Phase Deviation', line: { color: '#f43f5e', width: 2 } }
        ];
    } else if (state.domain === 'freq' || state.domain === 'power') {
        let freqs = [];
        let mags = [];
        let p_factor = state.domain === 'power' ? 1 : 0;
        
        if (state.mode === 'AM') {
            freqs = [state.fc - state.fm, state.fc, state.fc + state.fm];
            mags = p_factor ? [(state.m * state.m) / 4, 1, (state.m * state.m) / 4] : [state.m / 2, 1, state.m / 2];
        } else if (state.mode === 'DSB-SC') {
            freqs = [state.fc - state.fm, state.fc + state.fm];
            mags = p_factor ? [(state.m * state.m) / 4, (state.m * state.m) / 4] : [state.m / 2, state.m / 2];
        } else if (state.mode === 'SSB-SC') {
            freqs = [state.fc + state.fm];
            mags = p_factor ? [(state.m * state.m) / 4] : [state.m / 2];
        } else if (state.mode === 'VSB') {
            freqs = [state.fc - state.fm, state.fc, state.fc + state.fm];
            mags = p_factor ? [(state.m * state.m) / 16, 0.04, (state.m * state.m) / 4] : [state.m / 4, 0.2, state.m / 2];
        } else {
            for (let k = -5; k <= 5; k++) {
                freqs.push(state.fc + k * state.fm);
                let besselVal = Math.abs(besselJ(Math.abs(k), state.m));
                mags.push(p_factor ? besselVal * besselVal : besselVal);
            }
        }
        
        let noiseFreqs = [];
        let noiseMags = [];
        for(let i=0; i<50; i++) {
            noiseFreqs.push(i * 20);
            noiseMags.push(state.noise * Math.random() * (p_factor ? 0.05 : 0.2));
        }
        
        return [
            { x: freqs, y: mags, type: 'bar', name: state.domain === 'freq' ? 'Spectrum' : 'Power', marker: { color: state.domain === 'freq' ? '#fbbf24' : '#f43f5e' } },
            { x: noiseFreqs, y: noiseMags, type: 'scatter', mode: 'lines', fill: 'tozeroy', name: 'Noise Floor', line: {color: 'rgba(255, 255, 255, 0.1)'} }
        ];
    }
}

function besselJ(n, x) {
    if (x === 0) return n === 0 ? 1 : 0;
    let sum = 0;
    for (let m = 0; m < 10; m++) {
        let num = Math.pow(-1, m) * Math.pow(x / 2, n + 2 * m);
        let den = factorial(m) * factorial(n + m);
        sum += num / den;
    }
    return sum;
}

function factorial(num) {
    let rval = 1;
    for (let i = 2; i <= num; i++) rval = rval * i;
    return rval;
}

function updatePlotLayout() {
    let layout = { ...layoutTemplate };
    let domainNames = { 'time': 'Time', 'freq': 'Frequency', 'phase': 'Phase', 'power': 'Power', 'polar': 'Polar (I/Q)' };
    layout.title = `${state.mode} Modulation (${domainNames[state.domain]} Domain)`;
    
    if (state.domain === 'time') {
        layout.xaxis.title = 'Time (s)';
        layout.yaxis.title = 'Amplitude';
        layout.yaxis.range = [-3, 3];
        if (typeof t !== 'undefined' && t.length > 0) layout.xaxis.range = [t[0], t[t.length-1]];
    } else if (state.domain === 'phase') {
        layout.xaxis.title = 'Time (s)';
        layout.yaxis.title = 'Phase Deviation (rad)';
        layout.yaxis.range = [-3, 3];
        if (typeof t !== 'undefined' && t.length > 0) layout.xaxis.range = [t[0], t[t.length-1]];
    } else if (state.domain === 'polar') {
        layout.xaxis.title = 'In-Phase (I)';
        layout.yaxis.title = 'Quadrature (Q)';
        layout.xaxis.range = [-2, 2];
        layout.yaxis.range = [-2, 2];
        layout.width = layout.height; // Try to make it square
    } else if (state.domain === 'freq' || state.domain === 'power') {
        layout.xaxis.title = 'Frequency (Hz)';
        layout.yaxis.title = state.domain === 'freq' ? 'Magnitude' : 'Power (Watts)';
        layout.yaxis.range = [0, 1.2];
        layout.xaxis.range = [Math.max(0, state.fc - state.fm * 8), state.fc + state.fm * 8];
    }
    return layout;
}

function initPlot() {
    let data = generateData();
    let layout = updatePlotLayout();
    Plotly.newPlot(plotDiv, data, layout, {responsive: true, displayModeBar: false});
    updateCalculations();
}

function updatePlot() {
    let data = generateData();
    let layout = updatePlotLayout();
    Plotly.react(plotDiv, data, layout, {responsive: true, displayModeBar: false});
}

// Audio Engine
function initAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        destNode = audioCtx.createMediaStreamDestination();
    }
    
    if (state.isPlaying) stopAudio();
    
    carrierOsc = audioCtx.createOscillator();
    modulatorOsc = audioCtx.createOscillator();
    
    let masterGain = audioCtx.createGain();
    masterGain.gain.value = 0.2;
    masterGain.connect(audioCtx.destination);
    masterGain.connect(destNode);
    
    // Add AWGN Noise to Audio
    if (state.noise > 0) {
        let bufferSize = audioCtx.sampleRate * 2; 
        let noiseBuffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
        let output = noiseBuffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) output[i] = Math.random() * 2 - 1;
        
        noiseSource = audioCtx.createBufferSource();
        noiseSource.buffer = noiseBuffer;
        noiseSource.loop = true;
        
        let noiseGain = audioCtx.createGain();
        noiseGain.gain.value = state.noise * 0.2; 
        noiseSource.connect(noiseGain);
        noiseGain.connect(masterGain);
        noiseSource.start();
    }
    
    if (state.mode === 'AM' || state.mode === 'DSB-SC') {
        let amGain = audioCtx.createGain();
        carrierOsc.type = 'sine';
        carrierOsc.frequency.value = state.fc;
        modulatorOsc.type = state.msgShape;
        modulatorOsc.frequency.value = state.fm;
        
        let modGain = audioCtx.createGain();
        modGain.gain.value = state.m; 
        
        let constantNode = audioCtx.createConstantSource();
        constantNode.offset.value = state.mode === 'AM' ? 1 : 0;
        
        modulatorOsc.connect(modGain);
        modGain.connect(amGain.gain);
        constantNode.connect(amGain.gain);
        
        carrierOsc.connect(amGain);
        amGain.connect(masterGain);
        
        constantNode.start();
        
    } else if (state.mode === 'SSB-SC') {
        carrierOsc.type = 'sine';
        carrierOsc.frequency.value = state.fc + state.fm; 
        
        let gain = audioCtx.createGain();
        gain.gain.value = state.m / 2;
        carrierOsc.connect(gain);
        gain.connect(masterGain);
        
    } else if (state.mode === 'VSB') {
        carrierOsc.type = 'sine';
        carrierOsc.frequency.value = state.fc + state.fm; 
        
        vsbOsc2 = audioCtx.createOscillator();
        vsbOsc2.type = 'sine';
        vsbOsc2.frequency.value = state.fc - state.fm; 
        
        vsbOsc3 = audioCtx.createOscillator();
        vsbOsc3.type = 'sine';
        vsbOsc3.frequency.value = state.fc; 
        
        let g1 = audioCtx.createGain(); g1.gain.value = state.m / 2;
        let g2 = audioCtx.createGain(); g2.gain.value = state.m / 4;
        let g3 = audioCtx.createGain(); g3.gain.value = 0.2;
        
        carrierOsc.connect(g1);
        vsbOsc2.connect(g2);
        vsbOsc3.connect(g3);
        
        g1.connect(masterGain);
        g2.connect(masterGain);
        g3.connect(masterGain);
        
        vsbOsc2.start();
        vsbOsc3.start();

    } else {
        carrierOsc.type = 'sine';
        carrierOsc.frequency.value = state.fc;
        modulatorOsc.type = state.msgShape;
        modulatorOsc.frequency.value = state.fm;
        
        let modGain = audioCtx.createGain();
        modGain.gain.value = state.m * state.fm; 
        
        modulatorOsc.connect(modGain);
        modGain.connect(carrierOsc.frequency);
        
        carrierOsc.connect(masterGain);
    }
    
    carrierOsc.start();
    modulatorOsc.start();
}

function restartAudio() {
    if(state.isPlaying) {
        stopAudio();
        initAudio();
    }
}

function stopAudio() {
    if (carrierOsc) { carrierOsc.stop(); carrierOsc.disconnect(); carrierOsc = null; }
    if (modulatorOsc) { modulatorOsc.stop(); modulatorOsc.disconnect(); modulatorOsc = null; }
    if (vsbOsc2) { vsbOsc2.stop(); vsbOsc2.disconnect(); vsbOsc2 = null; }
    if (vsbOsc3) { vsbOsc3.stop(); vsbOsc3.disconnect(); vsbOsc3 = null; }
    if (noiseSource) { noiseSource.stop(); noiseSource.disconnect(); noiseSource = null; }
}

function toggleAudio() {
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
    
    state.isPlaying = !state.isPlaying;
    if (state.isPlaying) {
        initAudio();
        audioToggle.classList.add('playing');
        audioToggle.innerHTML = '<span class="icon">⏹</span> Sound: ON';
    } else {
        stopAudio();
        audioToggle.classList.remove('playing');
        audioToggle.innerHTML = '<span class="icon">▶</span> Sound: OFF';
    }
}

// Event Listeners
function handleInput() {
    state.fc = parseFloat(fcSlider.value);
    state.fm = parseFloat(fmSlider.value);
    state.m = parseFloat(miSlider.value);
    state.noise = parseFloat(noiseSlider.value);
    state.animSpeed = parseFloat(animSpeedSlider.value);
    
    fcVal.innerText = state.fc;
    fmVal.innerText = state.fm;
    miVal.innerText = state.m;
    noiseVal.innerText = state.noise.toFixed(2);
    speedVal.innerText = state.animSpeed.toFixed(1) + 'x';
    
    updatePlot();
    updateCalculations();
    
    if(window.audioTimeout) clearTimeout(window.audioTimeout);
    window.audioTimeout = setTimeout(() => {
        if(state.isPlaying) restartAudio();
    }, 100);
}

function handleStateChange() {
    state.mode = modModeSelect.value;
    state.msgShape = msgShapeSelect.value;
    state.domain = getDomain();
    state.showDemod = showDemodCheckbox.checked;
    
    updatePlot();
    updateCalculations();
    if(state.isPlaying) restartAudio();
}

// Attach Listeners
fcSlider.addEventListener('input', handleInput);
fmSlider.addEventListener('input', handleInput);
miSlider.addEventListener('input', handleInput);
noiseSlider.addEventListener('input', handleInput);
animSpeedSlider.addEventListener('input', handleInput);

modModeSelect.addEventListener('change', handleStateChange);
msgShapeSelect.addEventListener('change', handleStateChange);
showDemodCheckbox.addEventListener('change', handleStateChange);

domainTime.addEventListener('change', handleStateChange);
domainFreq.addEventListener('change', handleStateChange);
domainPhase.addEventListener('change', handleStateChange);
domainPower.addEventListener('change', handleStateChange);
domainPolar.addEventListener('change', handleStateChange);

audioToggle.addEventListener('click', toggleAudio);

let isAnimating = false;
let animationId = null;
let timeOffset = 0;
let lastTime = 0;

function animatePlot(timestamp) {
    if (!isAnimating) return;
    
    if (!lastTime) lastTime = timestamp;
    // Scale delta based on speed slider
    const delta = ((timestamp - lastTime) / 1000) * state.animSpeed;
    lastTime = timestamp;
    
    timeOffset += delta;
    
    for (let i = 0; i < N; i++) {
        t[i] = (i / Fs) + timeOffset;
    }
    
    updatePlot();
    
    animationId = requestAnimationFrame(animatePlot);
}

btnToggleAnimation.addEventListener('click', () => {
    isAnimating = !isAnimating;
    if (isAnimating) {
        btnToggleAnimation.innerText = 'Stop Animation';
        btnToggleAnimation.classList.add('recording');
        lastTime = 0;
        animationId = requestAnimationFrame(animatePlot);
    } else {
        btnToggleAnimation.innerText = 'Start Animation';
        btnToggleAnimation.classList.remove('recording');
        cancelAnimationFrame(animationId);
    }
});

// Download Chart Logic
btnDownloadChart.addEventListener('click', () => {
    Plotly.downloadImage(plotDiv, {format: 'png', width: 800, height: 600, filename: 'WaveSim_Chart'});
});

// Record Audio Logic
btnRecordAudio.addEventListener('click', () => {
    if (!audioCtx) {
        alert("Please play some sound first to initialize the audio context!");
        return;
    }
    
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
        btnRecordAudio.innerText = 'Record Audio';
        btnRecordAudio.classList.remove('recording');
    } else {
        recordedChunks = [];
        mediaRecorder = new MediaRecorder(destNode.stream);
        
        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) recordedChunks.push(e.data);
        };
        
        mediaRecorder.onstop = () => {
            const blob = new Blob(recordedChunks, { type: 'audio/webm' }); 
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            a.download = 'WaveSim_Audio.webm';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                document.body.removeChild(a);
                window.URL.revokeObjectURL(url);
            }, 100);
        };
        
        mediaRecorder.start();
        btnRecordAudio.innerText = 'Stop Recording';
        btnRecordAudio.classList.add('recording');
        
        if (!state.isPlaying) toggleAudio();
    }
});

// Modal Logic
btnShowCircuit.addEventListener('click', () => {
    circuitModal.classList.add('show');
    
    if (state.mode === 'AM') {
        modalTitle.innerText = "DSB-FC (Standard AM) Block Diagram";
        diagramContainer.innerHTML = `
            <div class="diagram-block">Message m(t)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-adder">+ DC(1)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-adder">×</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">AM Signal</div>
        `;
        diagramDesc.innerText = "In Standard AM (DSB-FC), the message signal is added to a DC offset (usually 1) and then multiplied by the high-frequency carrier signal c(t).";
    } else if (state.mode === 'DSB-SC') {
        modalTitle.innerText = "DSB-SC Block Diagram";
        diagramContainer.innerHTML = `
            <div class="diagram-block">Message m(t)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-adder">×</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">DSB-SC Signal</div>
        `;
        diagramDesc.innerText = "In Double Sideband Suppressed Carrier, the message signal is directly multiplied by the carrier signal without a DC offset. The carrier is suppressed, saving power.";
    } else if (state.mode === 'SSB-SC') {
        modalTitle.innerText = "SSB-SC (USB) Block Diagram";
        diagramContainer.innerHTML = `
            <div class="diagram-block">Message m(t)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">DSB-SC Modulator</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">Sideband Filter</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">SSB Signal</div>
        `;
        diagramDesc.innerText = "In Single Sideband Suppressed Carrier, a DSB-SC signal is passed through a sharp bandpass filter to eliminate one of the sidebands, saving exactly half the bandwidth.";
    } else if (state.mode === 'VSB') {
        modalTitle.innerText = "VSB Block Diagram";
        diagramContainer.innerHTML = `
            <div class="diagram-block">Message m(t)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">DSB-SC Modulator</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">VSB Filter</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">VSB Signal</div>
        `;
        diagramDesc.innerText = "In Vestigial Sideband Modulation, a standard sideband filter is relaxed, allowing a 'vestige' (small portion) of the other sideband to pass. This is historically used in analog TV broadcasting.";
    } else if (state.mode === 'FM') {
        modalTitle.innerText = "FM Block Diagram";
        diagramContainer.innerHTML = `
            <div class="diagram-block">Message m(t)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">Integrator</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">Phase Modulator</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">FM Signal</div>
        `;
        diagramDesc.innerText = "In Frequency Modulation, the message signal is integrated and then fed into a Phase Modulator (or directly into a VCO) to vary the frequency of the carrier.";
    } else if (state.mode === 'PM') {
        modalTitle.innerText = "PM Block Diagram";
        diagramContainer.innerHTML = `
            <div class="diagram-block">Message m(t)</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">Phase Modulator</div>
            <div class="diagram-arrow">→</div>
            <div class="diagram-block">PM Signal</div>
        `;
        diagramDesc.innerText = "In Phase Modulation, the phase of the carrier signal is varied directly in proportion to the message signal.";
    }
});

closeModal.addEventListener('click', () => {
    circuitModal.classList.remove('show');
});

window.addEventListener('click', (e) => {
    if (e.target === circuitModal) {
        circuitModal.classList.remove('show');
    }
});

// Initialize
initPlot();
