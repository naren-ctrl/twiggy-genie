'use client';

/**
 * Bonus: voice ordering, using the browser's own speech features.
 * No server and no AI cost. Speech input works in Chrome and Edge, not in
 * Firefox, so the mic button is only shown where it works.
 */
import { useEffect, useRef, useState } from 'react';

export function useVoice(onHeard: (text: string) => void) {
  const [canListen, setCanListen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakOn, setSpeakOn] = useState(false);
  const heard = useRef(onHeard);
  heard.current = onHeard;

  useEffect(() => {
    const w = window as any;
    setCanListen(Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition));
  }, []);

  function listen() {
    const w = window as any;
    const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Recognition || listening) return;
    const recognition = new Recognition();
    recognition.lang = 'en-IN'; // Indian English, which also copes with Hinglish
    recognition.onresult = (event: any) => {
      setSpeakOn(true); // spoke to us, so speak back
      heard.current(event.results[0][0].transcript);
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = () => setListening(false);
    setListening(true);
    recognition.start();
  }

  function say(text: string) {
    if (!speakOn || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const speech = new SpeechSynthesisUtterance(text.replace(/\*\*/g, '').replace(/₹/g, 'rupees '));
    speech.lang = 'en-IN';
    window.speechSynthesis.speak(speech);
  }

  function toggleSpeak() {
    if (speakOn) window.speechSynthesis?.cancel();
    setSpeakOn(!speakOn);
  }

  return { canListen, listening, listen, speakOn, toggleSpeak, say };
}
