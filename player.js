// version: 1.3.0
// Live Music Player — runs offline from a local folder in Chrome.
// Songs and their settings are loaded from playlist.js (window.PLAYLIST) in the same folder.
'use strict';

(function () {

    // ------------------------------------------------------------------
    // Icons (static Feather-style SVG markup — no dynamic content)
    // ------------------------------------------------------------------
    const ICON_PATHS = {
        play: '<polygon points="5 3 19 12 5 21 5 3"></polygon>',
        pause: '<rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect>',
        up: '<polyline points="18 15 12 9 6 15"></polyline>',
        down: '<polyline points="6 9 12 15 18 9"></polyline>',
        trash: '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>',
        grip: '<circle cx="9" cy="6" r="1"></circle><circle cx="15" cy="6" r="1"></circle><circle cx="9" cy="12" r="1"></circle><circle cx="15" cy="12" r="1"></circle><circle cx="9" cy="18" r="1"></circle><circle cx="15" cy="18" r="1"></circle>',
        music: '<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
        repeat: '<polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>',
        target: '<circle cx="12" cy="12" r="10"></circle><circle cx="12" cy="12" r="6"></circle><circle cx="12" cy="12" r="2"></circle>',
        x: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>'
    };

    function icon(name, size) {
        const s = size || 16;
        const span = document.createElement('span');
        span.innerHTML = '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
            'stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICON_PATHS[name] + '</svg>';
        return span.firstChild;
    }

    // Small DOM builder. Text always goes in via textContent, so nothing is parsed as HTML.
    function el(tag, props, children) {
        const node = document.createElement(tag);
        if (props) {
            for (const key of Object.keys(props)) {
                const val = props[key];
                if (val === undefined || val === null || val === false) continue;
                if (key === 'class') node.className = val;
                else if (key === 'text') node.textContent = val;
                else if (key === 'dataset') Object.assign(node.dataset, val);
                else if (key.startsWith('on')) node.addEventListener(key.slice(2), val);
                else if (val === true) node.setAttribute(key, '');
                else node.setAttribute(key, String(val));
            }
        }
        for (const child of [].concat(children || [])) {
            if (child === null || child === undefined || child === false) continue;
            node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
        return node;
    }

    const $ = (id) => document.getElementById(id);

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------
    const PLAYLIST_FILE = 'playlist.js';
    const MAX_TEXT = 2000;

    function uid() {
        return 'c' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    }

    function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

    function round1(n) { return Math.round(n * 10) / 10; }

    // m:ss for displays
    function fmt(sec) {
        if (!isFinite(sec) || sec < 0) sec = 0;
        const s = Math.floor(sec + 0.0001);
        return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }

    // m:ss.s for editable start / end fields
    function fmtPrecise(sec) {
        if (sec === null || sec === undefined || !isFinite(sec)) return '';
        const tenths = Math.round(sec * 10);
        const m = Math.floor(tenths / 600);
        const rest = (tenths - m * 600) / 10;
        return m + ':' + (rest < 10 ? '0' : '') + rest.toFixed(1);
    }

    // Accepts "83.5", "1:23.5", "1:23" or "0:01:23". Returns seconds, null for empty, NaN if invalid.
    function parseTime(text) {
        const t = String(text).trim();
        if (t === '') return null;
        if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(t)) return NaN;
        const parts = t.split(':');
        let total = 0;
        for (let i = 0; i < parts.length; i++) {
            const v = parseFloat(parts[i]);
            if (i > 0 && v >= 60) return NaN;
            total = total * 60 + v;
        }
        return round1(total);
    }

    function stripExt(name) { return name.replace(/\.mp3$/i, ''); }

    // Filenames only — the songs must sit next to player.html.
    function isValidFileName(name) {
        return typeof name === 'string' && name.length > 0 && name.length <= 255 &&
            !/[\\/]/.test(name) && name !== '.' && name !== '..' && /\.mp3$/i.test(name);
    }

    function cleanText(v, max) {
        return typeof v === 'string' ? v.replace(/\u0000/g, '').slice(0, max || MAX_TEXT) : '';
    }

    function bumpVersion(v) {
        const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || ''));
        if (!m) return '1.0.0';
        return m[1] + '.' + m[2] + '.' + (Number(m[3]) + 1);
    }

    // ------------------------------------------------------------------
    // Toasts
    // ------------------------------------------------------------------
    function showToast(message, type) {
        const toast = document.createElement('div');
        toast.className = 'toast ' + (type || 'success');
        toast.innerText = message;
        $('toast-container').appendChild(toast);
        setTimeout(() => {
            toast.classList.add('leaving');
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------
    const state = {
        showName: '',
        fileVersion: '',
        cues: [],            // { id, file, title, notes, volume, start, end, loop }
        currentId: null,     // the cue loaded in the player
        selectedId: null,    // the cue open in the Edit detail panel
        mode: 'edit',
        playState: 'stopped',  // stopped | playing | paused
        dirty: false,
        durations: {},       // file -> seconds
        missing: new Set()   // files that failed to load
    };

    let dirHandle = null;    // FileSystemDirectoryHandle for the player folder

    function normaliseCue(raw) {
        if (!raw || !isValidFileName(raw.file)) return null;
        let start = Number(raw.start);
        if (!isFinite(start) || start < 0) start = 0;
        let end = raw.end === null || raw.end === undefined || raw.end === '' ? null : Number(raw.end);
        if (end !== null && (!isFinite(end) || end <= start)) end = null;
        let volume = Number(raw.volume);
        if (!isFinite(volume)) volume = 100;
        return {
            id: uid(),
            file: raw.file,
            title: cleanText(raw.title, 200) || stripExt(raw.file),
            notes: cleanText(raw.notes),
            volume: clamp(Math.round(volume), 0, 100),
            start: round1(start),
            end: end === null ? null : round1(end),
            loop: raw.loop === true
        };
    }

    function loadFromPlaylistFile() {
        const data = window.PLAYLIST;
        if (!data || typeof data !== 'object') return false;
        state.showName = cleanText(data.showName, 120);
        state.fileVersion = typeof data.version === 'string' ? data.version : '';
        const list = Array.isArray(data.cues) ? data.cues : [];
        let skipped = 0;
        for (const raw of list) {
            const cue = normaliseCue(raw);
            if (cue) state.cues.push(cue); else skipped++;
        }
        if (skipped) showToast(skipped + ' invalid entr' + (skipped === 1 ? 'y was' : 'ies were') + ' skipped in playlist.js', 'danger');
        return true;
    }

    function indexOfId(id) { return state.cues.findIndex(c => c.id === id); }
    function currentIndex() { return indexOfId(state.currentId); }
    function currentCue() { return state.cues[currentIndex()] || null; }
    function cueById(id) { return state.cues[indexOfId(id)] || null; }

    function markDirty() {
        state.dirty = true;
        renderSaveStatus();
    }

    // Where the song stops: its end point, else the file's length.
    function segmentEnd(cue) {
        if (!cue) return 0;
        if (cue.end !== null) return cue.end;
        const d = state.durations[cue.file];
        if (isFinite(d)) return d;
        if (loadedId === cue.id && isFinite(audio.duration)) return audio.duration;
        return 0;
    }

    function segmentLength(cue) { return Math.max(0, segmentEnd(cue) - (cue ? cue.start : 0)); }

    // ------------------------------------------------------------------
    // Probe files for duration / existence
    // ------------------------------------------------------------------
    const probed = new Set();

    function probeFile(file) {
        if (probed.has(file)) return;
        probed.add(file);
        const a = new Audio();
        a.preload = 'metadata';
        a.addEventListener('loadedmetadata', () => {
            state.durations[file] = a.duration;
            state.missing.delete(file);
            a.removeAttribute('src');
            a.load();
            renderLists();
            renderNowNext();
            updateTimes();
        }, { once: true });
        a.addEventListener('error', () => {
            state.missing.add(file);
            renderLists();
            renderNowNext();
        }, { once: true });
        a.src = encodeURIComponent(file);
    }

    function reprobe(file) {
        probed.delete(file);
        probeFile(file);
    }

    // ------------------------------------------------------------------
    // Audio engine
    // ------------------------------------------------------------------
    const audio = new Audio();
    audio.preload = 'auto';
    let loadedId = null;
    let rafId = null;

    function loadCurrent() {
        const cue = currentCue();
        if (!cue) {
            if (loadedId !== null) {
                audio.pause();
                audio.removeAttribute('src');
                audio.load();
            }
            loadedId = null;
            return;
        }
        if (loadedId === cue.id) return;
        loadedId = cue.id;
        audio.src = encodeURIComponent(cue.file);
        audio.volume = cue.volume / 100;
        try { audio.currentTime = cue.start; } catch (e) { /* applied once metadata loads */ }
    }

    audio.addEventListener('loadedmetadata', () => {
        const cue = currentCue();
        if (!cue || loadedId !== cue.id) return;
        state.durations[cue.file] = audio.duration;
        if (state.playState === 'stopped' && Math.abs(audio.currentTime - cue.start) > 0.05) {
            audio.currentTime = cue.start;
        }
        updateTimes();
    });

    // How close to the very end of the file a repeating song jumps back, so the loop has no gap.
    const LOOP_MARGIN = 0.05;

    // Called on every animation frame and on timeupdate (which keeps firing when the tab is in
    // the background). Enforces the stop point, and loops a repeating song back to its start.
    // Returns true if the song finished and the next one was cued.
    function checkEnd() {
        const cue = currentCue();
        if (state.playState !== 'playing' || !cue || loadedId !== cue.id) return false;
        let stopAt = cue.end;
        if (stopAt === null && cue.loop && isFinite(audio.duration)) stopAt = audio.duration - LOOP_MARGIN;
        if (stopAt === null || audio.currentTime < stopAt) return false;
        if (cue.loop) {
            audio.currentTime = cue.start;
            return false;
        }
        finishCue();
        return true;
    }

    audio.addEventListener('timeupdate', checkEnd);

    audio.addEventListener('ended', () => {
        if (state.playState !== 'playing') return;
        const cue = currentCue();
        if (cue && cue.loop) {
            audio.currentTime = cue.start;
            const p = audio.play();
            if (p && p.catch) p.catch(() => { /* reported by the error handler */ });
        } else {
            finishCue();
        }
    });

    audio.addEventListener('error', () => {
        const cue = currentCue();
        if (!cue || loadedId !== cue.id || !audio.getAttribute('src')) return;
        state.missing.add(cue.file);
        if (state.playState === 'playing') {
            showToast('Could not play "' + cue.title + '" — file not found', 'danger');
        }
        setPlayState('stopped');
        renderLists();
        renderNowNext();
    });

    function setPlayState(ps) {
        state.playState = ps;
        if (ps === 'playing') startLoop(); else stopLoop();
        renderTransport();
        renderNowNext();
        renderLists();
    }

    function startLoop() {
        if (rafId !== null) return;
        const tick = () => {
            if (checkEnd()) return;
            updateTimes();
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
    }

    function stopLoop() {
        if (rafId !== null) cancelAnimationFrame(rafId);
        rafId = null;
        updateTimes();
    }

    // Stop the current song and park the playhead at its start point.
    function stopAtStart() {
        audio.pause();
        const cue = currentCue();
        if (cue && loadedId === cue.id) {
            try { audio.currentTime = cue.start; } catch (e) { /* not loaded yet */ }
        }
    }

    // Make a cue current: stops whatever is playing and waits at the new song's start.
    function setCurrent(id) {
        audio.pause();
        state.currentId = id;
        loadCurrent();
        stopAtStart();
        setPlayState('stopped');
        scrollCurrentIntoView();
    }

    function play() {
        const cue = currentCue();
        if (!cue) { showToast('No song to play — add songs in Edit mode', 'info'); return; }
        if (state.missing.has(cue.file)) {
            showToast('"' + cue.file + '" is missing from the player folder', 'danger');
            reprobe(cue.file);
            return;
        }
        loadCurrent();
        if (state.playState === 'stopped') {
            try { audio.currentTime = cue.start; } catch (e) { /* applied on load */ }
        }
        audio.volume = cue.volume / 100;
        const p = audio.play();
        setPlayState('playing');
        if (p && p.catch) {
            p.catch((err) => {
                if (err && err.name === 'AbortError') return;
                if (state.playState === 'playing' && loadedId === cue.id) {
                    setPlayState('stopped');
                    showToast('Could not play "' + cue.title + '"', 'danger');
                }
            });
        }
    }

    function pause() {
        audio.pause();
        setPlayState('paused');
    }

    function togglePlay() {
        if (state.playState === 'playing') pause(); else play();
        flash('t-play');
    }

    function restart() {
        if (!currentCue()) return;
        stopAtStart();
        setPlayState('stopped');
        flash('t-restart');
    }

    function next() {
        const i = currentIndex();
        flash('t-next');
        if (i < 0) return;
        if (i >= state.cues.length - 1) {
            restart();
            showToast('Already at the last song', 'info');
            return;
        }
        setCurrent(state.cues[i + 1].id);
    }

    function prev() {
        const i = currentIndex();
        flash('t-prev');
        if (i < 0) return;
        if (i === 0) {
            restart();
            showToast('Already at the first song', 'info');
            return;
        }
        setCurrent(state.cues[i - 1].id);
    }

    // A song reached its end (or end point): stop and cue the next one.
    function finishCue() {
        audio.pause();
        const i = currentIndex();
        if (i >= 0 && i < state.cues.length - 1) {
            setCurrent(state.cues[i + 1].id);
        } else {
            stopAtStart();
            setPlayState('stopped');
            showToast('End of the running order', 'info');
        }
    }

    function seekToFraction(frac) {
        const cue = currentCue();
        if (!cue || loadedId !== cue.id) return;
        const len = segmentLength(cue);
        if (!len) return;
        audio.currentTime = cue.start + clamp(frac, 0, 0.999) * len;
        if (state.playState === 'stopped') setPlayState('paused');
        updateTimes();
    }

    function flash(id) {
        const b = $(id);
        if (!b) return;
        b.classList.add('flash');
        setTimeout(() => b.classList.remove('flash'), 180);
    }

    // ------------------------------------------------------------------
    // Rendering — sidebar / transport / times
    // ------------------------------------------------------------------
    function renderSaveStatus() {
        const pill = $('save-pill');
        pill.textContent = state.dirty ? 'Unsaved changes' : 'Saved';
        pill.className = 'status-pill ' + (state.dirty ? 'warning' : 'success');

        const fs = $('folder-status');
        fs.textContent = '';
        if (dirHandle) {
            fs.append('Saving to folder ', el('strong', { text: dirHandle.name }));
        } else if (window.showDirectoryPicker) {
            fs.textContent = 'No folder connected yet. You\'ll be asked to choose the player folder when you save.';
        } else {
            fs.textContent = 'This browser can\'t write to folders. Save downloads playlist.js instead.';
        }
        $('btn-folder-label').textContent = dirHandle ? 'Folder: ' + dirHandle.name : 'Connect folder';
    }

    function statusFor(cue) {
        if (!cue) return { text: 'No song', cls: 'neutral' };
        if (state.missing.has(cue.file)) return { text: 'Missing', cls: 'danger' };
        if (cue.id !== state.currentId) return null;
        if (state.playState === 'playing') return { text: 'Playing', cls: 'success' };
        if (state.playState === 'paused') return { text: 'Paused', cls: 'warning' };
        return { text: 'Ready', cls: 'info' };
    }

    function renderTransport() {
        const cue = currentCue();
        const i = currentIndex();
        $('t-num').textContent = cue ? String(i + 1) : '–';
        $('t-title').textContent = cue ? cue.title : 'No song cued';
        const st = statusFor(cue) || { text: 'Ready', cls: 'info' };
        $('t-pill').textContent = st.text;
        $('t-pill').className = 'status-pill ' + st.cls;
        $('t-loop').classList.toggle('hidden', !(cue && cue.loop));

        const playing = state.playState === 'playing';
        const label = $('t-play-label');
        label.textContent = '';
        label.append(icon(playing ? 'pause' : 'play'), playing ? 'Pause' : 'Play');
        $('t-play').classList.toggle('is-playing', playing);

        const has = state.cues.length > 0;
        $('t-play').disabled = !has;
        $('t-restart').disabled = !has;
        $('t-prev').disabled = !has || i <= 0;
        $('t-next').disabled = !has || i >= state.cues.length - 1;
    }

    function updateTimes() {
        const cue = currentCue();
        let elapsed = 0, len = 0;
        if (cue) {
            len = segmentLength(cue);
            const pos = loadedId === cue.id && audio.readyState > 0 ? audio.currentTime : cue.start;
            elapsed = clamp(pos - cue.start, 0, len || 0);
        }
        const remaining = Math.max(0, len - elapsed);
        const frac = len ? elapsed / len : 0;

        $('t-elapsed').textContent = fmt(elapsed);
        $('t-remaining').textContent = '-' + fmt(remaining);
        $('t-progress').firstElementChild.style.width = (frac * 100).toFixed(2) + '%';

        if (state.mode !== 'edit') {
            const big = $('big-remaining');
            const counting = state.playState === 'playing' && len > 0 && cue && !cue.loop;
            big.textContent = '-' + fmt(remaining);
            big.classList.toggle('urgent', counting && remaining <= 10);
            big.classList.toggle('warn', counting && remaining > 10 && remaining <= 30);
            $('big-elapsed').textContent = fmt(elapsed) + ' / ' + fmt(len);
            $('big-progress').firstElementChild.style.width = (frac * 100).toFixed(2) + '%';
        }
    }

    // ------------------------------------------------------------------
    // Rendering — Show / Rehearsal
    // ------------------------------------------------------------------
    function fillNotes(box, notes) {
        box.textContent = '';
        box.classList.toggle('empty', !notes);
        box.append(el('span', { class: 'notes-label', text: 'Notes' }), notes || 'No notes');
    }

    function renderNowNext() {
        if (state.mode === 'edit') return;
        const i = currentIndex();
        const cue = currentCue();
        const nextCue = i >= 0 ? state.cues[i + 1] : null;

        $('now-title').textContent = cue ? (i + 1) + '. ' + cue.title : 'No songs yet';
        $('now-file').textContent = cue ? cue.file : 'Add songs in Edit mode.';
        fillNotes($('now-notes'), cue ? cue.notes : '');
        const st = statusFor(cue) || { text: 'Ready', cls: 'info' };
        $('now-pill').textContent = st.text;
        $('now-pill').className = 'status-pill ' + st.cls;
        $('now-loop').classList.toggle('hidden', !(cue && cue.loop));

        if (nextCue) {
            $('next-title').textContent = (i + 2) + '. ' + nextCue.title;
            const bits = [fmt(segmentLength(nextCue))];
            if (nextCue.loop) bits.push('Repeats until stopped');
            if (nextCue.volume !== 100) bits.push('Volume ' + nextCue.volume + '%');
            if (state.missing.has(nextCue.file)) bits.push('FILE MISSING');
            $('next-meta').textContent = bits.join(' · ');
            fillNotes($('next-notes'), nextCue.notes);
            $('next-notes').classList.remove('hidden');
        } else {
            $('next-title').textContent = cue ? 'End of the running order' : '—';
            $('next-meta').textContent = '';
            $('next-notes').classList.add('hidden');
        }
        updateTimes();
    }

    function renderShowList() {
        const list = $('show-list');
        list.textContent = '';
        const rehearsal = state.mode === 'rehearsal';
        $('list-hint').textContent = rehearsal ? 'Click a song to cue it' : 'Double-click a song to cue it';
        const ci = currentIndex();

        if (!state.cues.length) {
            list.append(emptyState('No songs in the running order yet.'));
            return;
        }
        state.cues.forEach((cue, i) => {
            const st = statusFor(cue);
            const row = el('li', {
                class: 'cue-row' + (cue.id === state.currentId ? ' current selected' : '') + (i < ci ? ' played' : ''),
                dataset: { id: cue.id }
            }, [
                el('span', { class: 'cue-num', text: String(i + 1) }),
                el('div', { class: 'cue-main' }, [
                    el('div', { class: 'cue-title' }, [
                        el('span', { class: 'cue-title-text', text: cue.title }),
                        st ? el('span', { class: 'status-pill ' + st.cls, text: st.text }) : null,
                        cue.loop ? loopPill() : null
                    ]),
                    cue.notes ? el('div', { class: 'cue-sub', text: cue.notes.replace(/\s+/g, ' ') }) : null
                ]),
                el('span', { class: 'cue-time', text: fmt(segmentLength(cue)) })
            ]);
            row.addEventListener(rehearsal ? 'click' : 'dblclick', () => {
                if (cue.id !== state.currentId || state.playState !== 'stopped') setCurrent(cue.id);
            });
            list.append(row);
        });
    }

    function scrollCurrentIntoView() {
        const listId = state.mode === 'edit' ? 'edit-list' : 'show-list';
        const list = $(listId);
        const row = list.querySelector('[data-id="' + CSS.escape(state.currentId || '') + '"]');
        if (!row) return;
        // Scroll only the list's own scroller (or the content area), never the whole page layout.
        const scroller = state.mode === 'edit' ? $('content') : list;
        const sr = scroller.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        if (state.mode !== 'edit') {
            // Running order: keep the current song near the top (previous song just above it)
            // so the songs coming up stay in view.
            const prevRow = row.previousElementSibling;
            scroller.scrollTop += (rr.top - sr.top) - (prevRow ? prevRow.offsetHeight : 0);
            return;
        }
        if (rr.top < sr.top) scroller.scrollTop -= sr.top - rr.top;
        else if (rr.bottom > sr.bottom) scroller.scrollTop += rr.bottom - sr.bottom;
    }

    function loopPill() {
        return el('span', { class: 'status-pill neutral', title: 'Repeats until stopped' }, [icon('repeat', 11), 'Repeat']);
    }

    function emptyState(text) {
        return el('li', { class: 'empty-state' }, [icon('music', 48), el('p', { text: text })]);
    }

    // ------------------------------------------------------------------
    // Rendering — Edit
    // ------------------------------------------------------------------
    let dragId = null;

    function renderEditList() {
        const list = $('edit-list');
        list.textContent = '';
        if (!state.cues.length) {
            list.append(emptyState('No songs yet. Click "Add songs" to pick mp3 files from the player folder.'));
            return;
        }
        state.cues.forEach((cue, i) => {
            const st = statusFor(cue);
            const sub = [el('span', { class: 'mono', text: cue.file })];
            if (cue.volume !== 100) sub.push(' · Vol ' + cue.volume + '%');
            if (cue.start > 0 || cue.end !== null) sub.push(' · ' + fmtPrecise(cue.start) + '–' + (cue.end !== null ? fmtPrecise(cue.end) : 'end'));
            if (cue.notes) sub.push(' · ' + cue.notes.replace(/\s+/g, ' '));

            const row = el('li', {
                class: 'cue-row' + (cue.id === state.selectedId ? ' selected' : '') + (cue.id === state.currentId ? ' current' : ''),
                draggable: 'true',
                dataset: { id: cue.id }
            }, [
                el('span', { class: 'drag-handle', title: 'Drag to reorder' }, [icon('grip', 16)]),
                el('span', { class: 'cue-num', text: String(i + 1) }),
                el('div', { class: 'cue-main' }, [
                    el('div', { class: 'cue-title' }, [
                        el('span', { class: 'cue-title-text', text: cue.title }),
                        st ? el('span', { class: 'status-pill ' + st.cls, text: st.text }) : null,
                        cue.loop ? loopPill() : null
                    ]),
                    el('div', { class: 'cue-sub' }, sub)
                ]),
                el('span', { class: 'cue-time', text: fmt(segmentLength(cue)) }),
                el('div', { class: 'cue-actions' }, [
                    iconButton('up', 'Move up', i === 0, (e) => { e.stopPropagation(); moveCue(cue.id, i - 1); }),
                    iconButton('down', 'Move down', i === state.cues.length - 1, (e) => { e.stopPropagation(); moveCue(cue.id, i + 1); })
                ])
            ]);

            row.addEventListener('click', () => selectCue(cue.id));
            row.addEventListener('dragstart', (e) => {
                dragId = cue.id;
                row.classList.add('dragging');
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', cue.id);
            });
            row.addEventListener('dragend', () => {
                dragId = null;
                row.classList.remove('dragging');
                clearDropMarks();
            });
            row.addEventListener('dragover', (e) => {
                if (!dragId || dragId === cue.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const r = row.getBoundingClientRect();
                const after = e.clientY > r.top + r.height / 2;
                clearDropMarks();
                row.classList.add(after ? 'drop-after' : 'drop-before');
            });
            row.addEventListener('dragleave', () => row.classList.remove('drop-before', 'drop-after'));
            row.addEventListener('drop', (e) => {
                if (!dragId || dragId === cue.id) return;
                e.preventDefault();
                const after = row.classList.contains('drop-after');
                const from = indexOfId(dragId);
                let to = indexOfId(cue.id) + (after ? 1 : 0);
                if (from < to) to--;
                clearDropMarks();
                moveCue(dragId, to);
            });
            list.append(row);
        });
    }

    function clearDropMarks() {
        document.querySelectorAll('.drop-before, .drop-after').forEach(n => n.classList.remove('drop-before', 'drop-after'));
    }

    function iconButton(name, title, disabled, onclick) {
        return el('button', {
            class: 'btn icon-only', type: 'button', title: title, 'aria-label': title,
            disabled: disabled, onclick: onclick
        }, [icon(name, 14)]);
    }

    function renderDetail() {
        const panel = $('detail-panel');
        panel.textContent = '';
        const cue = cueById(state.selectedId);
        if (!cue) {
            panel.append(el('div', { class: 'empty-state' }, [
                icon('music', 48),
                el('p', { text: state.cues.length ? 'Select a song to edit its notes, volume and start/end points.' : 'Add songs to get started.' })
            ]));
            return;
        }
        const i = indexOfId(cue.id);
        const isCurrent = cue.id === state.currentId;

        const titleInput = el('input', { class: 'input', type: 'text', id: 'f-title', maxlength: '200', autocomplete: 'off' });
        titleInput.value = cue.title;
        titleInput.addEventListener('input', () => {
            cue.title = cleanText(titleInput.value, 200);
            markDirty();
            renderLists();
            renderTransport();
            $('detail-heading').textContent = (i + 1) + '. ' + (cue.title || cue.file);
        });
        titleInput.addEventListener('blur', () => {
            if (!cue.title.trim()) {
                cue.title = stripExt(cue.file);
                titleInput.value = cue.title;
                renderLists();
                renderTransport();
            }
        });

        const notesInput = el('textarea', { class: 'input', id: 'f-notes', maxlength: String(MAX_TEXT), placeholder: 'e.g. Starts quiet. Fade out when the dancers finish.' });
        notesInput.value = cue.notes;
        notesInput.addEventListener('input', () => {
            cue.notes = cleanText(notesInput.value);
            markDirty();
            renderLists();
        });

        const volOut = el('output', { text: cue.volume + '%' });
        const volInput = el('input', { type: 'range', min: '0', max: '100', step: '1', id: 'f-volume' });
        volInput.value = String(cue.volume);
        volInput.addEventListener('input', () => {
            cue.volume = clamp(parseInt(volInput.value, 10) || 0, 0, 100);
            volOut.textContent = cue.volume + '%';
            if (loadedId === cue.id) audio.volume = cue.volume / 100;
            markDirty();
            renderLists();
        });

        const loopInput = el('input', { type: 'checkbox', id: 'f-loop', role: 'switch' });
        loopInput.checked = cue.loop;
        loopInput.addEventListener('change', () => {
            cue.loop = loopInput.checked;
            loopInput.blur();   // so Space goes back to play / pause
            markDirty();
            renderLists();
            renderTransport();
            updateTimes();
        });

        const startInput = timeInput('f-start', fmtPrecise(cue.start), '0:00.0');
        const endInput = timeInput('f-end', fmtPrecise(cue.end), 'end of file');

        function commitTimes() {
            const s = parseTime(startInput.value);
            const e = parseTime(endInput.value);
            const start = s === null ? 0 : s;
            const dur = state.durations[cue.file];
            let ok = true;
            startInput.classList.remove('invalid');
            endInput.classList.remove('invalid');
            if (isNaN(start) || start < 0 || (isFinite(dur) && start >= dur)) { startInput.classList.add('invalid'); ok = false; }
            if (e !== null && (isNaN(e) || e <= start || (isFinite(dur) && e > dur + 0.05))) { endInput.classList.add('invalid'); ok = false; }
            if (!ok) { showToast('Start must be before end, and both inside the song', 'danger'); return; }
            const changedStart = start !== cue.start;
            cue.start = start;
            cue.end = e;
            startInput.value = fmtPrecise(cue.start);
            endInput.value = fmtPrecise(cue.end);
            if (changedStart && cue.id === state.currentId && state.playState === 'stopped') stopAtStart();
            markDirty();
            renderLists();
            updateTimes();
        }
        startInput.addEventListener('change', commitTimes);
        endInput.addEventListener('change', commitTimes);

        function playheadButton(input, which) {
            return el('button', {
                class: 'btn icon-only', type: 'button',
                title: isCurrent ? 'Use the current playhead position as the ' + which + ' point' : 'Cue this song first to use the playhead',
                'aria-label': 'Use playhead for ' + which,
                disabled: !isCurrent,
                onclick: () => {
                    if (loadedId !== cue.id || audio.readyState === 0) { showToast('The song is not loaded yet', 'info'); return; }
                    input.value = fmtPrecise(round1(audio.currentTime));
                    commitTimes();
                }
            }, [icon('target', 16)]);
        }

        panel.append(
            el('div', { class: 'panel-title' }, [
                el('h2', { id: 'detail-heading', text: (i + 1) + '. ' + cue.title }),
                el('button', { class: 'btn icon-only', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => selectCue(null) }, [icon('x', 16)])
            ]),
            el('div', { class: 'form-group' }, [
                el('label', { for: 'f-title', text: 'Title' }), titleInput
            ]),
            el('div', { class: 'form-group' }, [
                el('label', { text: 'File' }),
                el('input', { class: 'input mono', type: 'text', readonly: true, value: cue.file, 'aria-label': 'File name' }),
                state.missing.has(cue.file) ? el('small', { text: 'This file was not found in the player folder. Copy it there, then reload the page.' }) : null
            ]),
            el('div', { class: 'form-group' }, [
                el('label', { for: 'f-notes', text: 'Notes' }), notesInput,
                el('small', { text: 'Shown in large text in Show mode while this song is playing, and under "Next up" before it.' })
            ]),
            el('div', { class: 'form-group' }, [
                el('label', { for: 'f-volume', text: 'Volume' }),
                el('div', { class: 'range-row' }, [volInput, volOut])
            ]),
            el('div', { class: 'form-group' }, [
                el('label', { class: 'toggle-row', for: 'f-loop' }, [
                    el('span', { class: 'toggle' }, [loopInput, el('span', { class: 'toggle-track' })]),
                    el('span', { text: 'Repeat until stopped' })
                ]),
                el('small', { text: 'Plays from "Start at" to "Stop at" (or the end of the file) over and over, until you press Space, \u2190 or \u2193.' })
            ]),
            el('div', { class: 'form-row' }, [
                el('div', { class: 'form-group' }, [
                    el('label', { for: 'f-start', text: 'Start at' }),
                    el('div', { class: 'time-field' }, [startInput, playheadButton(startInput, 'start')])
                ]),
                el('div', { class: 'form-group' }, [
                    el('label', { for: 'f-end', text: 'Stop at' }),
                    el('div', { class: 'time-field' }, [endInput, playheadButton(endInput, 'stop')])
                ])
            ]),
            el('small', { class: 'muted', text: 'Times as m:ss.s (e.g. 1:05.5). Leave "Stop at" empty to play to the end. To use the target buttons, cue this song, play it in the transport bar below and click at the moment you want.' }),
            el('div', { class: 'form-actions' }, [
                el('button', { class: 'btn danger small', type: 'button', onclick: () => confirmRemove(cue.id) }, [icon('trash', 16), 'Remove']),
                el('button', { class: 'btn small', type: 'button', title: 'Add this song again, as a separate entry (e.g. a reprise)', onclick: () => duplicateCue(cue.id) }, [icon('copy', 16), 'Duplicate']),
                el('button', { class: 'btn primary small', type: 'button', disabled: isCurrent, onclick: () => { setCurrent(cue.id); renderDetail(); } }, [icon('play', 16), isCurrent ? 'Cued' : 'Cue this song'])
            ])
        );
    }

    function timeInput(id, value, placeholder) {
        const input = el('input', { class: 'input', type: 'text', id: id, placeholder: placeholder, autocomplete: 'off', inputmode: 'decimal', maxlength: '12' });
        input.value = value;
        return input;
    }

    function selectCue(id) {
        state.selectedId = id;
        renderEditList();
        renderDetail();
    }

    function renderLists() {
        if (state.mode === 'edit') renderEditList(); else renderShowList();
    }

    function renderAll() {
        document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
        document.body.classList.toggle('mode-show', state.mode === 'show');
        $('view-edit').classList.toggle('active', state.mode === 'edit');
        $('view-show').classList.toggle('active', state.mode !== 'edit');

        if (state.mode === 'edit') {
            $('show-name').value = state.showName;
            renderEditList();
            renderDetail();
        } else {
            const rehearsal = state.mode === 'rehearsal';
            // Show mode drops the page title and show name to give the cues the whole screen.
            $('show-header').classList.toggle('hidden', !rehearsal);
            $('show-heading').textContent = rehearsal ? 'Rehearsal' : 'Show';
            $('show-subheading').textContent = state.showName || (rehearsal ? 'Practise and jump around freely.' : 'Ready to run the show.');
            $('rehearsal-note').classList.toggle('hidden', !rehearsal);
            $('big-progress').classList.toggle('seekable', rehearsal);
            renderShowList();
            renderNowNext();
        }
        $('t-progress').classList.toggle('seekable', state.mode !== 'show');
        renderTransport();
        renderSaveStatus();
        updateTimes();
    }

    function setMode(mode) {
        if (mode === state.mode) return;
        if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
        state.mode = mode;
        renderAll();
        scrollCurrentIntoView();
    }

    // ------------------------------------------------------------------
    // Editing operations
    // ------------------------------------------------------------------
    function addFiles(names) {
        let added = 0, skipped = 0;
        for (const name of names) {
            if (!isValidFileName(name)) { skipped++; continue; }
            state.cues.push({ id: uid(), file: name, title: stripExt(name), notes: '', volume: 100, start: 0, end: null, loop: false });
            probeFile(name);
            added++;
        }
        if (added) {
            if (!currentCue()) setCurrent(state.cues[0].id);
            markDirty();
            renderAll();
            showToast('Added ' + added + ' song' + (added === 1 ? '' : 's'));
        }
        if (skipped) showToast(skipped + ' file' + (skipped === 1 ? ' was' : 's were') + ' skipped (only .mp3 files)', 'danger');
    }

    function moveCue(id, to) {
        const from = indexOfId(id);
        if (from < 0) return;
        to = clamp(to, 0, state.cues.length - 1);
        if (from === to) return;
        const [cue] = state.cues.splice(from, 1);
        state.cues.splice(to, 0, cue);
        markDirty();
        renderEditList();
        if (state.selectedId) renderDetail();
        renderTransport();
    }

    function duplicateCue(id) {
        const i = indexOfId(id);
        if (i < 0) return;
        const copy = Object.assign({}, state.cues[i], { id: uid() });
        state.cues.splice(i + 1, 0, copy);
        state.selectedId = copy.id;
        markDirty();
        renderAll();
        showToast('Duplicated "' + copy.title + '"');
    }

    function removeCue(id) {
        const i = indexOfId(id);
        if (i < 0) return;
        const [cue] = state.cues.splice(i, 1);
        if (state.selectedId === id) state.selectedId = null;
        if (state.currentId === id) {
            const replacement = state.cues[Math.min(i, state.cues.length - 1)];
            audio.pause();
            state.currentId = replacement ? replacement.id : null;
            loadedId = null;
            loadCurrent();
            stopAtStart();
            state.playState = 'stopped';
            stopLoop();
        }
        markDirty();
        renderAll();
        showToast('Removed "' + cue.title + '"');
    }

    // ------------------------------------------------------------------
    // Modals
    // ------------------------------------------------------------------
    let confirmAction = null;

    function openModal(id) { $(id).classList.add('active'); }
    function closeModals() {
        document.querySelectorAll('.modal.active').forEach(m => m.classList.remove('active'));
        confirmAction = null;
    }
    function modalOpen() { return !!document.querySelector('.modal.active'); }

    function confirmRemove(id) {
        const cue = cueById(id);
        if (!cue) return;
        $('confirm-title').textContent = 'Remove song?';
        $('confirm-text').textContent = '"' + cue.title + '" will be removed from the running order. The mp3 file itself is not deleted.';
        confirmAction = () => removeCue(id);
        openModal('confirm-modal');
        $('confirm-ok').focus();
    }

    // ------------------------------------------------------------------
    // Folder access (File System Access API) — handle kept in IndexedDB
    // ------------------------------------------------------------------
    const DB_NAME = 'live-music-player';
    const DB_STORE = 'handles';

    function idb(mode, fn) {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('no indexedDB')); return; }
            const open = indexedDB.open(DB_NAME, 1);
            open.onupgradeneeded = () => open.result.createObjectStore(DB_STORE);
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const db = open.result;
                const tx = db.transaction(DB_STORE, mode);
                const req = fn(tx.objectStore(DB_STORE));
                tx.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
                tx.onerror = () => { db.close(); reject(tx.error); };
            };
        });
    }

    // The page's own file name, used to check the right folder was chosen.
    function ownFileName() {
        try { return decodeURIComponent(location.pathname.split('/').pop()) || 'player.html'; }
        catch (e) { return 'player.html'; }
    }

    async function restoreFolder() {
        try {
            const h = await idb('readonly', s => s.get('dir'));
            if (h && h.kind === 'directory') {
                dirHandle = h;
                renderSaveStatus();
            }
        } catch (e) { /* no stored folder */ }
    }

    async function connectFolder() {
        if (!window.showDirectoryPicker) {
            showToast('This browser can\'t write to folders — use Download instead', 'danger');
            return false;
        }
        let h;
        try {
            h = await window.showDirectoryPicker({ id: 'live-music-player', mode: 'readwrite' });
        } catch (e) {
            if (e && e.name === 'AbortError') return false;
            showToast('Could not open that folder', 'danger');
            return false;
        }
        try {
            await h.getFileHandle(ownFileName());
        } catch (e) {
            showToast('That folder doesn\'t contain ' + ownFileName() + ' — choose the folder the player is in', 'danger');
            return false;
        }
        dirHandle = h;
        try { await idb('readwrite', s => s.put(h, 'dir')); } catch (e) { /* remembered for this session only */ }
        renderSaveStatus();
        showToast('Connected to folder "' + h.name + '"');
        return true;
    }

    async function ensureWritePermission() {
        if (!dirHandle) return false;
        try {
            const opts = { mode: 'readwrite' };
            if ((await dirHandle.queryPermission(opts)) === 'granted') return true;
            return (await dirHandle.requestPermission(opts)) === 'granted';
        } catch (e) {
            return false;
        }
    }

    // ------------------------------------------------------------------
    // Saving playlist.js
    // ------------------------------------------------------------------
    function buildPlaylistJs(version) {
        const data = {
            version: version,
            showName: state.showName,
            savedAt: new Date().toISOString(),
            cues: state.cues.map(c => ({
                file: c.file, title: c.title, notes: c.notes, volume: c.volume, start: c.start, end: c.end, loop: c.loop
            }))
        };
        const lines = [
            '// version: ' + version,
            '// Playlist for Live Music Player — written by the player. Keep this file in the same folder as player.html.',
            '// Edit it from the player (Edit mode), not by hand.',
            'window.PLAYLIST = ' + JSON.stringify(data, null, 2) + ';',
            ''
        ];
        return lines.join('\n').replace(/\r?\n/g, '\r\n');
    }

    function markSaved(version) {
        state.fileVersion = version;
        state.dirty = false;
        renderSaveStatus();
    }

    async function save() {
        const version = state.fileVersion ? bumpVersion(state.fileVersion) : '1.0.0';
        const text = buildPlaylistJs(version);

        if (!window.showDirectoryPicker) {
            downloadText(text);
            markSaved(version);
            showToast('Downloaded playlist.js — move it into the player folder');
            return;
        }
        if (!dirHandle) {
            showToast('Choose the folder that contains the player', 'info');
            const ok = await connectFolder();
            if (!ok) return;
        }
        if (!(await ensureWritePermission())) {
            showToast('Permission to save into the folder was not given', 'danger');
            return;
        }
        try {
            const fh = await dirHandle.getFileHandle(PLAYLIST_FILE, { create: true });
            const w = await fh.createWritable();
            await w.write(text);
            await w.close();
            markSaved(version);
            showToast('Saved playlist.js (version ' + version + ')');
        } catch (e) {
            showToast('Could not write playlist.js — use Download instead', 'danger');
        }
    }

    function downloadText(text) {
        const blob = new Blob([text], { type: 'text/javascript' });
        const url = URL.createObjectURL(blob);
        const a = el('a', { href: url, download: PLAYLIST_FILE });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    }

    // ------------------------------------------------------------------
    // Adding songs
    // ------------------------------------------------------------------
    async function pickSongs() {
        if (window.showOpenFilePicker) {
            const opts = {
                multiple: true,
                id: 'live-music-player-songs',
                types: [{ description: 'MP3 audio', accept: { 'audio/mpeg': ['.mp3'] } }]
            };
            if (dirHandle) opts.startIn = dirHandle;
            let handles;
            try {
                handles = await window.showOpenFilePicker(opts);
            } catch (e) {
                if (e && e.name === 'AbortError') return;
                $('file-input').click();
                return;
            }
            if (dirHandle) {
                let outside = 0;
                for (const h of handles) {
                    try {
                        const rel = await dirHandle.resolve(h);
                        if (!rel || rel.length !== 1) outside++;
                    } catch (e) { /* can't check — the load check will catch it */ }
                }
                if (outside) {
                    showToast(outside + ' of those files ' + (outside === 1 ? 'is' : 'are') + ' not in the player folder. Copy ' + (outside === 1 ? 'it' : 'them') + ' there or ' + (outside === 1 ? 'it' : 'they') + ' won\'t play.', 'danger');
                }
            }
            addFiles(handles.map(h => h.name));
        } else {
            $('file-input').click();
        }
    }

    // ------------------------------------------------------------------
    // Keyboard
    // ------------------------------------------------------------------
    function isTyping(target) {
        if (!target || !target.tagName) return false;
        const tag = target.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return true;
        if (tag === 'INPUT') return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file'].includes(target.type);
        return false;
    }

    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) {
            e.preventDefault();
            save();
            return;
        }
        if (modalOpen()) {
            if (e.key === 'Escape') { e.preventDefault(); closeModals(); }
            return;
        }
        if (e.key === 'Escape' && isTyping(e.target)) { e.target.blur(); return; }
        if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;

        let handled = true;
        switch (e.key) {
            case ' ':
            case 'Spacebar':
                if (!e.repeat) togglePlay();
                break;
            case 'ArrowUp':
                if (!e.repeat) prev();
                break;
            case 'ArrowDown':
                if (!e.repeat) next();
                break;
            case 'ArrowLeft':
                if (!e.repeat) restart();
                break;
            default:
                handled = false;
        }
        if (handled) e.preventDefault();
    });

    // Stop Space from also "clicking" whichever button has focus.
    document.addEventListener('keyup', (e) => {
        if ((e.key === ' ' || e.key === 'Spacebar') && !isTyping(e.target) && !modalOpen()) e.preventDefault();
    });

    // ------------------------------------------------------------------
    // Wiring
    // ------------------------------------------------------------------
    function wire() {
        document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

        $('t-prev').addEventListener('click', prev);
        $('t-next').addEventListener('click', next);
        $('t-play').addEventListener('click', togglePlay);
        $('t-restart').addEventListener('click', restart);
        // Transport buttons never take focus, so the keyboard keeps working.
        document.querySelectorAll('.t-btn').forEach(b => b.addEventListener('mousedown', e => e.preventDefault()));

        function seekHandler(bar) {
            bar.addEventListener('click', (e) => {
                if (!bar.classList.contains('seekable')) return;
                const r = bar.getBoundingClientRect();
                seekToFraction((e.clientX - r.left) / r.width);
            });
        }
        seekHandler($('t-progress'));
        seekHandler($('big-progress'));

        $('btn-add').addEventListener('click', pickSongs);
        $('btn-folder').addEventListener('click', connectFolder);
        $('file-input').addEventListener('change', (e) => {
            addFiles(Array.from(e.target.files || []).map(f => f.name));
            e.target.value = '';
        });

        $('show-name').addEventListener('input', (e) => {
            state.showName = cleanText(e.target.value, 120);
            markDirty();
        });

        $('btn-save').addEventListener('click', save);
        $('btn-download').addEventListener('click', () => {
            const version = state.fileVersion ? bumpVersion(state.fileVersion) : '1.0.0';
            downloadText(buildPlaylistJs(version));
            showToast('Downloaded playlist.js — move it into the player folder to use it', 'info');
        });
        $('btn-help').addEventListener('click', () => openModal('help-modal'));

        document.querySelectorAll('.modal').forEach(m => {
            m.addEventListener('click', (e) => {
                if (e.target === m || e.target.closest('[data-close]')) closeModals();
            });
        });
        $('confirm-ok').addEventListener('click', () => {
            const fn = confirmAction;
            closeModals();
            if (fn) fn();
        });

        window.addEventListener('beforeunload', (e) => {
            if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
        });

        // Buttons other than transport give focus back to the page after a click, so keys keep working.
        document.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (b && !b.closest('.modal')) b.blur();
        });
    }

    // ------------------------------------------------------------------
    // Start-up
    // ------------------------------------------------------------------
    function init() {
        wire();
        const hadFile = loadFromPlaylistFile();
        state.cues.forEach(c => probeFile(c.file));
        if (state.cues.length) {
            state.currentId = state.cues[0].id;
            loadCurrent();
            state.mode = 'show';
        }
        renderAll();
        restoreFolder();
        if (!hadFile) {
            showToast('No playlist.js found — add songs to get started', 'info');
        } else if (state.cues.length) {
            showToast('Loaded ' + state.cues.length + ' song' + (state.cues.length === 1 ? '' : 's') + ' from playlist.js', 'info');
        }
    }

    init();
})();
