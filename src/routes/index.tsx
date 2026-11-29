import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Bus, Mic, Square, Send, Volume2, VolumeX, Hospital, TrainFront, Landmark, ShoppingBasket, MapPin, Navigation, SkipForward, TriangleAlert, Footprints, Satellite } from "lucide-react";
import { LANGUAGES, PHRASES, isOneStopBefore, nearestStop, respond, walkText, type Journey, type LangCode } from "@/lib/assistant";
import { STOP_INFO } from "@/lib/bus-data";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Friend ViLite Travel — Your voice bus companion" },
      { name: "description", content: "Speak in Telugu, Hindi, Kannada or English. Your friendly co-passenger tells you where to get down." },
      { property: "og:title", content: "Friend ViLite Travel" },
      { property: "og:description", content: "Voice-first regional language bus companion for Indian commuters." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

interface Msg { id: number; who: "me" | "friend"; text: string }
type MicState = "idle" | "listening" | "speaking";
type SR = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null };

const LANDMARKS: { key: string; icon: typeof Hospital; label: Record<LangCode, string>; phrase: string }[] = [
  { key: "hospital", icon: Hospital, label: { "en-IN": "Hospital", "te-IN": "ఆసుపత్రి", "hi-IN": "अस्पताल", "kn-IN": "ಆಸ್ಪತ್ರೆ" }, phrase: "I want to go to Gandhi Hospital. Where should I get down?" },
  { key: "station", icon: TrainFront, label: { "en-IN": "Railway", "te-IN": "రైల్వే", "hi-IN": "रेलवे", "kn-IN": "ರೈಲ್ವೆ" }, phrase: "Secunderabad railway station" },
  { key: "temple", icon: Landmark, label: { "en-IN": "Temple", "te-IN": "గుడి", "hi-IN": "मंदिर", "kn-IN": "ದೇವಸ್ಥಾನ" }, phrase: "Birla Mandir temple" },
  { key: "market", icon: ShoppingBasket, label: { "en-IN": "Market", "te-IN": "మార్కెట్", "hi-IN": "बाज़ार", "kn-IN": "ಮಾರುಕಟ್ಟೆ" }, phrase: "Koti market" },
];

const STATE_LABEL: Record<MicState, Record<LangCode, string>> = {
  idle: { "en-IN": "Tap & speak", "te-IN": "నొక్కి మాట్లాడండి", "hi-IN": "दबाकर बोलिए", "kn-IN": "ಒತ್ತಿ ಮಾತನಾಡಿ" },
  listening: { "en-IN": "Listening…", "te-IN": "వింటున్నాను…", "hi-IN": "सुन रहा हूँ…", "kn-IN": "ಕೇಳುತ್ತಿದ್ದೇನೆ…" },
  speaking: { "en-IN": "Speaking…", "te-IN": "మాట్లాడుతున్నాను…", "hi-IN": "बोल रहा हूँ…", "kn-IN": "ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ…" },
};

function Index() {
  const [lang, setLang] = useState<LangCode>("en-IN");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [mic, setMic] = useState<MicState>("idle");
  const [interim, setInterim] = useState("");
  const [text, setText] = useState("");
  const [voiceOn, setVoiceOn] = useState(true);
  const [srSupported, setSrSupported] = useState(true);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [idx, setIdx] = useState(0);
  const [gps, setGps] = useState<"waiting" | "live" | "demo">("waiting");
  const posRef = useRef<{ lat: number; lng: number } | undefined>(undefined);
  const recRef = useRef<SR | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(1);
  const voiceRef = useRef(voiceOn);
  voiceRef.current = voiceOn;
  const langRef = useRef(lang);
  langRef.current = lang;

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setSrSupported(Boolean(w["SpeechRecognition"] || w["webkitSpeechRecognition"]));
    if (!("geolocation" in navigator)) { setGps("demo"); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => { posRef.current = { lat: p.coords.latitude, lng: p.coords.longitude }; setGps("live"); },
      () => setGps("demo"),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 5000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  useEffect(() => { setMsgs([{ id: 0, who: "friend", text: PHRASES[lang].greet }]); }, [lang]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs, interim]);

  // Live GPS: advance to a stop ahead once within 200 m of it.
  useEffect(() => {
    if (!journey || gps !== "live") return;
    const t = setInterval(() => {
      const pos = posRef.current;
      if (!pos) return;
      const ahead = journey.stops.slice(idx + 1);
      const n = nearestStop(pos, ahead);
      if (n && n.km < 0.2) goTo(journey.stops.indexOf(n.stop));
    }, 3000);
    return () => clearInterval(t);
  });

  function speak(t: string) {
    if (!voiceRef.current || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(t);
    const l = langRef.current;
    u.lang = l;
    const voices = synth.getVoices();
    const v = voices.find((x) => x.lang === l) ?? voices.find((x) => x.lang.startsWith(l.slice(0, 2)));
    if (v) u.voice = v;
    u.rate = 0.92;
    u.onstart = () => setMic("speaking");
    u.onend = () => setMic((m) => (m === "speaking" ? "idle" : m));
    u.onerror = () => setMic((m) => (m === "speaking" ? "idle" : m));
    synth.speak(u);
  }

  function say(t: string) {
    setMsgs((m) => [...m, { id: idRef.current++, who: "friend", text: t }]);
    speak(t);
  }

  function goTo(next: number) {
    if (!journey) return;
    const i = Math.min(next, journey.stops.length - 1);
    setIdx(i);
    const p = PHRASES[langRef.current];
    if (isOneStopBefore(journey, i)) {
      navigator.vibrate?.([400, 150, 400, 150, 600]);
      say(p.getReady(journey.to));
    } else if (i === journey.stops.length - 1) {
      navigator.vibrate?.(300);
      say(`${p.arrived(journey.to)} ${walkText(journey.to, langRef.current)}`);
    }
  }

  function ask(input: string) {
    const q = input.trim();
    if (!q) return;
    const r = respond(q, lang, gps === "live" ? posRef.current : undefined);
    setMsgs((m) => [...m, { id: idRef.current++, who: "me", text: q }, { id: idRef.current++, who: "friend", text: r.text }]);
    if (r.journey) { setJourney(r.journey); setIdx(0); }
    speak(r.text);
  }

  function toggleMic() {
    if (mic === "listening") { recRef.current?.stop(); return; }
    if (mic === "speaking") { window.speechSynthesis.cancel(); setMic("idle"); return; }
    const w = window as unknown as Record<string, new () => SR>;
    const Ctor = w["SpeechRecognition"] ?? w["webkitSpeechRecognition"];
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = lang; rec.interimResults = true; rec.continuous = false;
    let finalText = "";
    rec.onresult = (e) => {
      let live = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i]!; const t = res[0]?.transcript ?? "";
        if (res.isFinal) finalText += t; else live += t;
      }
      setInterim(finalText + live);
    };
    rec.onend = () => { setMic("idle"); setInterim(""); if (finalText) ask(finalText); };
    rec.onerror = () => { setMic("idle"); setInterim(""); };
    recRef.current = rec;
    setMic("listening");
    rec.start();
  }

  const p = PHRASES[lang];
  const alert = journey !== null && isOneStopBefore(journey, idx);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col bg-background">
      {alert && journey && (
        <div role="alert" className="animate-flash sticky top-0 z-30 flex items-center gap-3 border-b-4 border-warning-foreground bg-warning px-4 py-4 text-warning-foreground">
          <TriangleAlert className="size-9 shrink-0" />
          <div className="min-w-0">
            <p className="text-xl font-extrabold leading-tight">{p.alertTitle}</p>
            <p className="font-semibold">{journey.to}</p>
          </div>
        </div>
      )}

      <header className="bg-sunrise rounded-b-[2rem] px-5 pb-5 pt-5 text-secondary-foreground">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-foreground"><Bus className="size-7" /></div>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-extrabold leading-tight">Friend ViLite Travel</h1>
              <p className="truncate text-sm opacity-85">Your bus dost</p>
            </div>
          </div>
          <button onClick={() => { setVoiceOn((v) => !v); window.speechSynthesis?.cancel(); setMic("idle"); }} aria-label={voiceOn ? "Mute voice" : "Unmute voice"} className="rounded-full bg-secondary-foreground/20 p-3">
            {voiceOn ? <Volume2 className="size-6" /> : <VolumeX className="size-6" />}
          </button>
        </div>
        <div className="mt-4 grid grid-cols-4 gap-1 rounded-full bg-secondary-foreground/15 p-1" role="radiogroup" aria-label="Language">
          {LANGUAGES.map((l) => (
            <button key={l.code} role="radio" aria-checked={lang === l.code} onClick={() => setLang(l.code)}
              className={`rounded-full py-2 text-sm font-bold transition ${lang === l.code ? "bg-accent text-accent-foreground shadow-sm" : ""}`}>
              {l.native}
            </button>
          ))}
        </div>
      </header>

      {journey && <Tracker journey={journey} idx={idx} gps={gps} lang={lang} onNext={() => goTo(idx + 1)} />}

      <section className="flex-1 space-y-3 px-4 py-4" aria-live="polite">
        {msgs.map((m) => (
          <div key={m.id} className={m.who === "me" ? "flex justify-end" : "flex justify-start"}>
            <p className={`max-w-[85%] rounded-3xl px-4 py-3 text-base leading-relaxed ${m.who === "me" ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md border border-border bg-card text-card-foreground"}`}>{m.text}</p>
          </div>
        ))}
        {interim && <div className="flex justify-end"><p className="max-w-[85%] rounded-3xl rounded-br-md border-2 border-dashed border-primary px-4 py-3 text-muted-foreground">{interim}…</p></div>}
        <div ref={endRef} />
      </section>

      <div className="sticky bottom-0 z-20 space-y-3 border-t border-border bg-background/95 px-4 pb-5 pt-3 backdrop-blur">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
          <div className="min-w-0 space-y-2">
            <p className="text-lg font-extrabold text-foreground" data-testid="mic-state">{STATE_LABEL[mic][lang]}</p>
            <form className="flex items-center rounded-full border-2 border-input bg-card pl-4 pr-1" onSubmit={(e) => { e.preventDefault(); ask(text); setText(""); }}>
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Gandhi Hospital ki vellali…" aria-label="Your question"
                className="min-w-0 flex-1 bg-transparent py-3 text-base outline-hidden placeholder:text-muted-foreground" />
              <button type="submit" aria-label="Send" className="rounded-full p-2 text-secondary"><Send className="size-5" /></button>
            </form>
          </div>
          <button onClick={toggleMic} disabled={!srSupported && mic !== "speaking"} aria-label={mic === "idle" ? "Speak" : mic === "listening" ? "Stop listening" : "Stop speaking"}
            className={`relative flex size-24 shrink-0 items-center justify-center rounded-full text-primary-foreground shadow-mic transition disabled:opacity-40 ${mic === "speaking" ? "bg-secondary" : "bg-primary"} ${mic === "idle" ? "animate-mic-glow" : ""}`}>
            {mic === "listening" && <span className="absolute inset-0 rounded-full bg-primary animate-pulse-ring" />}
            {mic === "speaking" ? (
              <span className="relative flex h-10 items-center gap-1">{[0, 1, 2, 3].map((i) => <span key={i} className="animate-bar h-10 w-1.5 rounded-full bg-secondary-foreground" style={{ animationDelay: `${i * 0.12}s` }} />)}</span>
            ) : mic === "listening" ? <Square className="relative size-9 fill-current" /> : <Mic className="relative size-11" />}
          </button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {LANDMARKS.map((l) => (
            <button key={l.key} onClick={() => ask(l.phrase)} className="flex flex-col items-center gap-1 rounded-2xl border-2 border-border bg-card py-3 font-bold text-foreground active:scale-95">
              <l.icon className="size-8 text-secondary" />
              <span className="text-xs">{l.label[lang]}</span>
            </button>
          ))}
        </div>
        <button onClick={() => ask("Gandhi Hospital ki vellali ekkada digali")} className="w-full truncate text-center text-sm font-semibold text-secondary underline">“Gandhi Hospital ki vellali ekkada digali”</button>
        {!srSupported && <p className="text-center text-xs text-muted-foreground">Voice input needs Chrome or Edge. You can still type or tap.</p>}
      </div>
    </main>
  );
}

function Tracker({ journey, idx, gps, lang, onNext }: { journey: Journey; idx: number; gps: "waiting" | "live" | "demo"; lang: LangCode; onNext: () => void }) {
  const p = PHRASES[lang];
  const left = journey.stops.length - 1 - idx;
  const done = left === 0;
  const visible = journey.stops.map((s, i) => ({ s, i })).filter(({ i }) => i >= idx - 1);
  const w = STOP_INFO[journey.to]?.walk;
  return (
    <section aria-label="Route tracker" className="mx-4 mt-4 overflow-hidden rounded-3xl border-2 border-secondary bg-card shadow-md">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 bg-secondary px-4 py-3 text-secondary-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <span className="rounded-lg bg-accent px-2.5 py-0.5 text-xl font-extrabold text-accent-foreground">{journey.route.number}</span>
          <span className="truncate font-bold">→ {journey.to}</span>
        </div>
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-secondary-foreground/20 px-2.5 py-1 text-xs font-bold">
          <Satellite className="size-3.5" />{gps === "live" ? "Live GPS" : gps === "waiting" ? "GPS…" : "Demo"}
        </span>
      </div>
      <div className="px-4 py-3">
        <p className="mb-2 text-2xl font-extrabold text-primary" data-testid="stops-left">{done ? journey.to : p.stopsLeft(left)}</p>
        <ol className="relative space-y-0">
          {visible.map(({ s, i }) => {
            const isCur = i === idx, isDest = i === journey.stops.length - 1, past = i < idx;
            return (
              <li key={s} className="relative flex items-center gap-3 py-1.5">
                <span className={`relative z-10 flex size-7 shrink-0 items-center justify-center rounded-full border-2 ${isCur ? "border-primary bg-primary text-primary-foreground" : isDest ? "border-warning-foreground bg-warning text-warning-foreground" : past ? "border-muted-foreground bg-muted" : "border-secondary bg-card"}`}>
                  {isCur ? <Navigation className="size-4" /> : isDest ? <MapPin className="size-4" /> : null}
                </span>
                <span className={`min-w-0 truncate ${isCur ? "text-lg font-extrabold text-foreground" : isDest ? "font-extrabold text-foreground" : past ? "text-muted-foreground line-through" : "font-semibold text-foreground"}`}>{s}</span>
              </li>
            );
          })}
        </ol>
        {w && (
          <p className="mt-2 flex items-start gap-2 rounded-2xl bg-muted p-3 text-sm font-semibold text-foreground">
            <Footprints className="mt-0.5 size-5 shrink-0 text-secondary" />{walkText(journey.to, lang)}
          </p>
        )}
      </div>
      <button onClick={onNext} disabled={done} className="flex w-full items-center justify-center gap-2 bg-primary py-4 text-lg font-extrabold text-primary-foreground disabled:opacity-50">
        <SkipForward className="size-6" /> Simulate next stop
      </button>
    </section>
  );
}
