/* Small, dependency-free sounds for AI Usage Monitor. */
(function () {
  "use strict";

  var STORAGE_KEY = "aiud.sound";
  var enabled = true;
  var context = null;
  var master = null;
  var lastTick = -Infinity;

  // Storage may be unavailable in private or restricted browser contexts.
  try {
    enabled = window.localStorage.getItem(STORAGE_KEY) !== "off";
  } catch (_) {}

  // Audio begins only after a real gesture, as browsers require.
  function startAudio() {
    window.removeEventListener("pointerdown", startAudio);
    window.removeEventListener("keydown", startAudio);

    try {
      var AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;

      if (!context) {
        context = new AudioContextClass();
        master = context.createGain();
        master.gain.value = 0.12;

        var compressor = context.createDynamicsCompressor();
        compressor.threshold.value = -24;
        compressor.knee.value = 24;
        compressor.ratio.value = 2;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.18;

        master.connect(compressor);
        compressor.connect(context.destination);
      }

      if (context.state === "suspended") {
        var resumed = context.resume();
        if (resumed && typeof resumed.catch === "function") resumed.catch(function () {});
      }
    } catch (_) {
      context = null;
      master = null;
    }
  }

  window.addEventListener("pointerdown", startAudio, { once: true });
  window.addEventListener("keydown", startAudio, { once: true });

  function ready() {
    return enabled && context && master && context.state === "running";
  }

  // A smooth envelope avoids clicks at either end of each tone.
  function tone(frequency, delay, duration, level, shape) {
    var start = context.currentTime + delay;
    var end = start + duration;
    var oscillator = context.createOscillator();
    var envelope = context.createGain();

    oscillator.type = shape || "sine";
    oscillator.frequency.setValueAtTime(frequency, start);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level, start + Math.min(0.012, duration / 3));
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);

    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(start);
    oscillator.stop(end + 0.005);
    oscillator.onended = function () {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  function setEnabled(value) {
    enabled = Boolean(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
    } catch (_) {}
    return enabled;
  }

  window.Sfx = {
    isEnabled: function () { return enabled; },
    setEnabled: setEnabled,
    toggle: function () { return setEnabled(!enabled); },

    tick: function () {
      if (!ready()) return;
      var now = context.currentTime;
      if (now - lastTick < 0.4) return;
      lastTick = now;
      tone(880, 0, 0.036, 0.13);
    },

    pop: function () {
      if (!ready()) return;
      tone(680, 0, 0.055, 0.3, "triangle");
    },

    whoosh: function () {
      if (!ready()) return;
      var duration = 0.25;
      var start = context.currentTime;
      var length = Math.ceil(context.sampleRate * duration);
      var buffer = context.createBuffer(1, length, context.sampleRate);
      var samples = buffer.getChannelData(0);
      for (var i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;

      var noise = context.createBufferSource();
      var filter = context.createBiquadFilter();
      var envelope = context.createGain();
      noise.buffer = buffer;
      filter.type = "bandpass";
      filter.Q.value = 0.65;
      filter.frequency.setValueAtTime(500, start);
      filter.frequency.exponentialRampToValueAtTime(1800, start + duration);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(0.18, start + 0.045);
      envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      noise.connect(filter);
      filter.connect(envelope);
      envelope.connect(master);
      noise.start(start);
      noise.stop(start + duration);
      noise.onended = function () {
        noise.disconnect();
        filter.disconnect();
        envelope.disconnect();
      };
    },

    chime: function () {
      if (!ready()) return;
      // C major, with overlapping notes and a light tail.
      tone(523.25, 0, 0.32, 0.33);
      tone(659.25, 0.13, 0.32, 0.29);
      tone(783.99, 0.26, 0.34, 0.27);
    },

    alert: function () {
      if (!ready()) return;
      tone(587.33, 0, 0.3, 0.27);
      tone(440, 0.2, 0.3, 0.25);
    },

    success: function () {
      if (!ready()) return;
      tone(783.99, 0, 0.18, 0.3, "triangle");
      tone(1174.66, 0.075, 0.24, 0.24);
    }
  };
}());
