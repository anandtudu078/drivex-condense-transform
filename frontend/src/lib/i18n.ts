/**
 * Spoken-language layer for the in-cab co-pilot and the voice commander.
 *
 * Only *voice* is localised: every phrase here is written for speech
 * synthesis, not for the on-screen chrome. The command vocabulary lets the
 * recogniser answer to English, Devanagari, Tamil, Telugu and Gurmukhi
 * keywords so an operator can talk in the language they selected.
 */

export type Language = 'en' | 'hi' | 'hinglish' | 'ta' | 'te' | 'pa';

export interface LanguageMeta {
  id: Language;
  /** Short label shown in the header selector. */
  label: string;
  /** Endonym, so speakers recognise their own language instantly. */
  native: string;
  /** BCP-47 tag handed to speech synthesis and recognition. */
  speechLang: string;
  /** Document language for `<html lang>`. */
  htmlLang: string;
}

export const LANGUAGES: LanguageMeta[] = [
  { id: 'en', label: 'English', native: 'English', speechLang: 'en-IN', htmlLang: 'en' },
  { id: 'hi', label: 'Hindi', native: 'हिन्दी', speechLang: 'hi-IN', htmlLang: 'hi' },
  { id: 'hinglish', label: 'Hinglish', native: 'Hinglish', speechLang: 'hi-IN', htmlLang: 'hi' },
  { id: 'ta', label: 'Tamil', native: 'தமிழ்', speechLang: 'ta-IN', htmlLang: 'ta' },
  { id: 'te', label: 'Telugu', native: 'తెలుగు', speechLang: 'te-IN', htmlLang: 'te' },
  { id: 'pa', label: 'Punjabi', native: 'ਪੰਜਾਬੀ', speechLang: 'pa-IN', htmlLang: 'pa' },
];

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && LANGUAGES.some((entry) => entry.id === value);
}

export function languageMeta(language: Language): LanguageMeta {
  return LANGUAGES.find((entry) => entry.id === language) ?? LANGUAGES[0];
}

/** BCP-47 tag for speech synthesis and recognition. */
export function speechLang(language: Language): string {
  return languageMeta(language).speechLang;
}

type RiskWord = 'HIGH' | 'MEDIUM' | 'LOW';
type TrendWord = 'RISING' | 'RECOVERING' | 'STABLE';

export interface PhraseSet {
  /** Zero-touch pinch when a vehicle turns HIGH risk. */
  highRisk: (vehicleId: string, speedKmh: number, reason: string) => string;
  /** Incoming dispatch command read out in the cab. */
  dispatch: (vehicleId: string, directive: string) => string;
  acknowledged: string;
  audioCheck: string;
  fleetSummary: (vehicles: number, high: number, alerts: number, dlq: number, average: number) => string;
  highRiskList: (count: number, ids: string[]) => string;
  noHighRisk: string;
  showAll: (count: number) => string;
  vehicleStatus: (
    vehicleId: string,
    speedKmh: number,
    safetyScore: number,
    risk: RiskWord,
    trend: TrendWord,
    intervention: string | null,
  ) => string;
  notRecognised: string;
  micBlocked: string;
  listening: string;
  heard: (transcript: string) => string;
  voiceUnavailable: string;
  compliancePosted: string;
  testSent: string;
  risk: Record<RiskWord, string>;
  trend: Record<TrendWord, string>;
}

const EN: PhraseSet = {
  highRisk: (id, speed, reason) =>
    `Warning. High risk on ${id}. ${speed} kilometres per hour. ${reason} Reduce speed now.`,
  dispatch: (id, directive) => `Dispatch command for ${id}. ${directive}`,
  acknowledged: 'Acknowledged. Reducing speed.',
  audioCheck: 'DriveX co-pilot audio check. You are connected and ready.',
  fleetSummary: (v, high, alerts, dlq, avg) =>
    `${v} active vehicles. ${high} high risk. ${alerts} recent alerts. ` +
    `${dlq} quarantined packets. Average fleet health ${avg} out of 100.`,
  highRiskList: (count, ids) =>
    `${count} high risk vehicle${count === 1 ? '' : 's'}: ${ids.join(', ')}.`,
  noHighRisk: 'No high risk vehicles right now.',
  showAll: (count) => `Showing all ${count} vehicles.`,
  vehicleStatus: (id, speed, score, risk, trend, intervention) =>
    `${id}. Speed ${speed} kilometres per hour. Safety score ${score} out of 100. ` +
    `${EN.risk[risk].toLowerCase()} risk, trend ${EN.trend[trend].toLowerCase()}. ` +
    (intervention ? `Active intervention: ${intervention}` : 'No intervention active.'),
  notRecognised:
    'Command not recognised. Try show high risk, status of a vehicle, fleet status, or show all.',
  micBlocked: 'Microphone access was blocked. Allow it in the browser to use voice commands.',
  listening: 'Listening for “acknowledged”…',
  heard: (transcript) => `Heard “${transcript}” — say “acknowledged”.`,
  voiceUnavailable: 'Voice acknowledgment is unavailable right now.',
  compliancePosted: 'Compliance posted. Reducing speed.',
  testSent: 'Test chime and voice prompt sent.',
  risk: { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' },
  trend: { RISING: 'Rising', RECOVERING: 'Recovering', STABLE: 'Stable' },
};

const HI: PhraseSet = {
  highRisk: (id, speed, reason) =>
    `चेतावनी। ${id} पर हाई रिस्क। गति ${speed} किलोमीटर प्रति घंटा। ${reason} अभी गति कम करें।`,
  dispatch: (id, directive) => `${id} के लिए डिस्पैच आदेश। ${directive}`,
  acknowledged: 'स्वीकार किया। गति कम कर रहे हैं।',
  audioCheck: 'ड्राइवएक्स को-पायलट ऑडियो जाँच। आप जुड़े हुए हैं और तैयार हैं।',
  fleetSummary: (v, high, alerts, dlq, avg) =>
    `${v} सक्रिय वाहन। ${high} हाई रिस्क। ${alerts} हाल के अलर्ट। ` +
    `${dlq} क्वारंटीन पैकेट। औसत फ्लीट स्वास्थ्य ${avg} में से 100।`,
  highRiskList: (count, ids) => `${count} हाई रिस्क वाहन: ${ids.join(', ')}।`,
  noHighRisk: 'अभी कोई हाई रिस्क वाहन नहीं है।',
  showAll: (count) => `सभी ${count} वाहन दिखाए जा रहे हैं।`,
  vehicleStatus: (id, speed, score, risk, trend, intervention) =>
    `${id}। गति ${speed} किलोमीटर प्रति घंटा। सेफ्टी स्कोर ${score} में से 100। ` +
    `${HI.risk[risk]} रिस्क, रुझान ${HI.trend[trend]}। ` +
    (intervention ? `सक्रिय हस्तक्षेप: ${intervention}` : 'कोई हस्तक्षेप सक्रिय नहीं है।'),
  notRecognised:
    'आदेश समझ नहीं आया। "हाई रिस्क दिखाओ", "फ्लीट स्थिति", या "सभी दिखाओ" कहें।',
  micBlocked: 'माइक्रोफ़ोन ब्लॉक है। वॉइस कमांड के लिए ब्राउज़र में अनुमति दें।',
  listening: '“स्वीकार” सुन रहे हैं…',
  heard: (transcript) => `सुना “${transcript}” — “स्वीकार” कहें।`,
  voiceUnavailable: 'वॉइस स्वीकृति अभी उपलब्ध नहीं है।',
  compliancePosted: 'अनुपालन दर्ज हुआ। गति कम कर रहे हैं।',
  testSent: 'टेस्ट चाइम और वॉइस प्रॉम्प्ट भेजा गया।',
  risk: { HIGH: 'उच्च', MEDIUM: 'मध्यम', LOW: 'कम' },
  trend: { RISING: 'बढ़ रहा', RECOVERING: 'सुधर रहा', STABLE: 'स्थिर' },
};

const HINGLISH: PhraseSet = {
  highRisk: (id, speed, reason) =>
    `Warning. ${id} par high risk. Speed ${speed} kilometre per hour. ${reason} Abhi speed kam karein.`,
  dispatch: (id, directive) => `${id} ke liye dispatch command. ${directive}`,
  acknowledged: 'Theek hai. Speed kam kar rahe hain.',
  audioCheck: 'DriveX co-pilot audio check. Aap connected aur ready hain.',
  fleetSummary: (v, high, alerts, dlq, avg) =>
    `${v} active gaadiyan. ${high} high risk. ${alerts} naye alerts. ` +
    `${dlq} quarantined packets. Fleet ki average health ${avg} mein se 100.`,
  highRiskList: (count, ids) => `${count} high risk gaadiyan: ${ids.join(', ')}.`,
  noHighRisk: 'Abhi koi high risk vehicle nahi hai.',
  showAll: (count) => `Saari ${count} gaadiyan dikha rahe hain.`,
  vehicleStatus: (id, speed, score, risk, trend, intervention) =>
    `${id}. Speed ${speed} kilometre per hour. Safety score ${score} out of 100. ` +
    `${HINGLISH.risk[risk]} risk, trend ${HINGLISH.trend[trend]}. ` +
    (intervention ? `Active intervention: ${intervention}` : 'Koi intervention active nahi hai.'),
  notRecognised:
    'Command samajh nahi aaya. "High risk dikhao", "fleet status", ya "sab dikhao" bolen.',
  micBlocked: 'Mic block hai. Voice command ke liye browser mein permission dein.',
  listening: '“Acknowledged” sun rahe hain…',
  heard: (transcript) => `Suna “${transcript}” — “acknowledged” bolen.`,
  voiceUnavailable: 'Voice acknowledgment abhi available nahi hai.',
  compliancePosted: 'Compliance post ho gaya. Speed kam kar rahe hain.',
  testSent: 'Test chime aur voice prompt bhej diya.',
  risk: { HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' },
  trend: { RISING: 'badh raha', RECOVERING: 'sudhar raha', STABLE: 'stable' },
};

const TA: PhraseSet = {
  highRisk: (id, speed, reason) =>
    `எச்சரிக்கை. ${id} இல் அதிக ஆபத்து. வேகம் ${speed} கிலோமீட்டர் மணிக்கு. ${reason} இப்போது வேகத்தைக் குறைக்கவும்.`,
  dispatch: (id, directive) => `${id} க்கான டிஸ்பாட்ச் உத்தரவு. ${directive}`,
  acknowledged: 'ஏற்றுக்கொண்டேன். வேகத்தைக் குறைக்கிறேன்.',
  audioCheck: 'டிரைவ்எக்ஸ் கோ-பைலட் ஒலி சரிபார்ப்பு. நீங்கள் இணைந்து தயாராக உள்ளீர்கள்.',
  fleetSummary: (v, high, alerts, dlq, avg) =>
    `${v} செயலில் உள்ள வாகனங்கள். ${high} அதிக ஆபத்து. ${alerts} சமீபத்திய எச்சரிக்கைகள். ` +
    `${dlq} தனிமைப்படுத்தப்பட்ட பாக்கெட்டுகள். சராசரி பிளீட் ஆரோக்கியம் ${avg} இல் 100.`,
  highRiskList: (count, ids) => `${count} அதிக ஆபத்து வாகனங்கள்: ${ids.join(', ')}.`,
  noHighRisk: 'இப்போது அதிக ஆபத்து வாகனங்கள் இல்லை.',
  showAll: (count) => `அனைத்து ${count} வாகனங்களையும் காட்டுகிறேன்.`,
  vehicleStatus: (id, speed, score, risk, trend, intervention) =>
    `${id}. வேகம் ${speed} கிலோமீட்டர் மணிக்கு. பாதுகாப்பு மதிப்பெண் ${score} இல் 100. ` +
    `${TA.risk[risk]} ஆபத்து, போக்கு ${TA.trend[trend]}. ` +
    (intervention ? `செயலில் உள்ள தலையீடு: ${intervention}` : 'தலையீடு எதுவும் இல்லை.'),
  notRecognised:
    'கட்டளை புரியவில்லை. "அதிக ஆபத்து காட்டு", "பிளீட் நிலை" அல்லது "அனைத்தும் காட்டு" என்று சொல்லுங்கள்.',
  micBlocked: 'மைக்ரோஃபோன் தடுக்கப்பட்டுள்ளது. குரல் கட்டளைகளுக்கு அனுமதி வழங்கவும்.',
  listening: '“ஏற்றுக்கொண்டேன்” கேட்கிறேன்…',
  heard: (transcript) => `“${transcript}” கேட்டது — “ஏற்றுக்கொண்டேன்” சொல்லுங்கள்.`,
  voiceUnavailable: 'குரல் ஏற்பு இப்போது கிடைக்கவில்லை.',
  compliancePosted: 'இணக்கம் பதிவானது. வேகத்தைக் குறைக்கிறேன்.',
  testSent: 'சோதனை ஒலியும் குரல் கட்டளையும் அனுப்பப்பட்டன.',
  risk: { HIGH: 'அதிக', MEDIUM: 'நடுத்தர', LOW: 'குறைவு' },
  trend: { RISING: 'உயர்கிறது', RECOVERING: 'மீள்கிறது', STABLE: 'நிலையானது' },
};

const TE: PhraseSet = {
  highRisk: (id, speed, reason) =>
    `హెచ్చరిక. ${id} పై అధిక ప్రమాదం. వేగం ${speed} కిలోమీటర్లు గంటకు. ${reason} ఇప్పుడే వేగం తగ్గించండి.`,
  dispatch: (id, directive) => `${id} కోసం డిస్పాచ్ ఆదేశం. ${directive}`,
  acknowledged: 'అంగీకరించాను. వేగం తగ్గిస్తున్నాను.',
  audioCheck: 'డ్రైవ్‌ఎక్స్ కో-పైలట్ ఆడియో పరీక్ష. మీరు కనెక్ట్ అయ్యారు మరియు సిద్ధంగా ఉన్నారు.',
  fleetSummary: (v, high, alerts, dlq, avg) =>
    `${v} యాక్టివ్ వాహనాలు. ${high} అధిక ప్రమాదం. ${alerts} తాజా హెచ్చరికలు. ` +
    `${dlq} క్వారంటైన్ ప్యాకెట్లు. సగటు ఫ్లీట్ ఆరోగ్యం ${avg} లో 100.`,
  highRiskList: (count, ids) => `${count} అధిక ప్రమాద వాహనాలు: ${ids.join(', ')}.`,
  noHighRisk: 'ప్రస్తుతం అధిక ప్రమాద వాహనాలు లేవు.',
  showAll: (count) => `అన్ని ${count} వాహనాలను చూపిస్తున్నాను.`,
  vehicleStatus: (id, speed, score, risk, trend, intervention) =>
    `${id}. వేగం ${speed} కిలోమీటర్లు గంటకు. భద్రతా స్కోరు ${score} లో 100. ` +
    `${TE.risk[risk]} ప్రమాదం, ధోరణి ${TE.trend[trend]}. ` +
    (intervention ? `యాక్టివ్ జోక్యం: ${intervention}` : 'ఏ జోక్యం లేదు.'),
  notRecognised:
    'ఆదేశం అర్థం కాలేదు. "అధిక ప్రమాదం చూపించు", "ఫ్లీట్ స్థితి" లేదా "అన్నీ చూపించు" అని చెప్పండి.',
  micBlocked: 'మైక్రోఫోన్ బ్లాక్ అయింది. వాయిస్ కమాండ్ల కోసం అనుమతి ఇవ్వండి.',
  listening: '“అంగీకరించాను” వింటున్నాను…',
  heard: (transcript) => `“${transcript}” విన్నాను — “అంగీకరించాను” చెప్పండి.`,
  voiceUnavailable: 'వాయిస్ అంగీకారం ఇప్పుడు అందుబాటులో లేదు.',
  compliancePosted: 'అనుపాలన నమోదైంది. వేగం తగ్గిస్తున్నాను.',
  testSent: 'టెస్ట్ చైమ్ మరియు వాయిస్ ప్రాంప్ట్ పంపబడ్డాయి.',
  risk: { HIGH: 'అధిక', MEDIUM: 'మధ్యస్థ', LOW: 'తక్కువ' },
  trend: { RISING: 'పెరుగుతోంది', RECOVERING: 'కోలుకుంటోంది', STABLE: 'స్థిరంగా' },
};

const PA: PhraseSet = {
  highRisk: (id, speed, reason) =>
    `ਚੇਤਾਵਨੀ। ${id} ਉੱਤੇ ਉੱਚ ਜੋਖਮ। ਗਤੀ ${speed} ਕਿਲੋਮੀਟਰ ਪ੍ਰਤੀ ਘੰਟਾ। ${reason} ਹੁਣੇ ਗਤੀ ਘਟਾਓ।`,
  dispatch: (id, directive) => `${id} ਲਈ ਡਿਸਪੈਚ ਹੁਕਮ। ${directive}`,
  acknowledged: 'ਮੰਨਿਆ ਗਿਆ। ਗਤੀ ਘਟਾ ਰਹੇ ਹਾਂ।',
  audioCheck: 'ਡਰਾਈਵਐਕਸ ਕੋ-ਪਾਇਲਟ ਆਡੀਓ ਜਾਂਚ। ਤੁਸੀਂ ਜੁੜੇ ਹੋਏ ਅਤੇ ਤਿਆਰ ਹੋ।',
  fleetSummary: (v, high, alerts, dlq, avg) =>
    `${v} ਸਰਗਰਮ ਵਾਹਨ। ${high} ਉੱਚ ਜੋਖਮ। ${alerts} ਤਾਜ਼ਾ ਅਲਰਟ। ` +
    `${dlq} ਕੁਆਰੰਟੀਨ ਪੈਕਟ। ਔਸਤ ਫਲੀਟ ਸਿਹਤ ${avg} ਵਿੱਚੋਂ 100।`,
  highRiskList: (count, ids) => `${count} ਉੱਚ ਜੋਖਮ ਵਾਹਨ: ${ids.join(', ')}।`,
  noHighRisk: 'ਹੁਣ ਕੋਈ ਉੱਚ ਜੋਖਮ ਵਾਹਨ ਨਹੀਂ ਹੈ।',
  showAll: (count) => `ਸਾਰੇ ${count} ਵਾਹਨ ਦਿਖਾ ਰਹੇ ਹਾਂ।`,
  vehicleStatus: (id, speed, score, risk, trend, intervention) =>
    `${id}। ਗਤੀ ${speed} ਕਿਲੋਮੀਟਰ ਪ੍ਰਤੀ ਘੰਟਾ। ਸੁਰੱਖਿਆ ਸਕੋਰ ${score} ਵਿੱਚੋਂ 100। ` +
    `${PA.risk[risk]} ਜੋਖਮ, ਰੁਝਾਨ ${PA.trend[trend]}। ` +
    (intervention ? `ਸਰਗਰਮ ਦਖਲ: ${intervention}` : 'ਕੋਈ ਦਖਲ ਸਰਗਰਮ ਨਹੀਂ।'),
  notRecognised:
    'ਹੁਕਮ ਸਮਝ ਨਹੀਂ ਆਇਆ। "ਉੱਚ ਜੋਖਮ ਦਿਖਾਓ", "ਫਲੀਟ ਸਥਿਤੀ" ਜਾਂ "ਸਾਰੇ ਦਿਖਾਓ" ਕਹੋ।',
  micBlocked: 'ਮਾਈਕ੍ਰੋਫ਼ੋਨ ਬਲੌਕ ਹੈ। ਵਾਇਸ ਕਮਾਂਡ ਲਈ ਬ੍ਰਾਊਜ਼ਰ ਵਿੱਚ ਇਜਾਜ਼ਤ ਦਿਓ।',
  listening: '“ਮੰਨਿਆ ਗਿਆ” ਸੁਣ ਰਹੇ ਹਾਂ…',
  heard: (transcript) => `“${transcript}” ਸੁਣਿਆ — “ਮੰਨਿਆ ਗਿਆ” ਕਹੋ।`,
  voiceUnavailable: 'ਵਾਇਸ ਪੁਸ਼ਟੀ ਹੁਣ ਉਪਲਬਧ ਨਹੀਂ ਹੈ।',
  compliancePosted: 'ਪਾਲਣਾ ਦਰਜ ਹੋਈ। ਗਤੀ ਘਟਾ ਰਹੇ ਹਾਂ।',
  testSent: 'ਟੈਸਟ ਚਾਈਮ ਅਤੇ ਵਾਇਸ ਪ੍ਰੋਂਪਟ ਭੇਜਿਆ ਗਿਆ।',
  risk: { HIGH: 'ਉੱਚ', MEDIUM: 'ਮੱਧਮ', LOW: 'ਘੱਟ' },
  trend: { RISING: 'ਵਧ ਰਿਹਾ', RECOVERING: 'ਸੁਧਰ ਰਿਹਾ', STABLE: 'ਸਥਿਰ' },
};

const PHRASES: Record<Language, PhraseSet> = {
  en: EN,
  hi: HI,
  hinglish: HINGLISH,
  ta: TA,
  te: TE,
  pa: PA,
};

export function phrasesFor(language: Language): PhraseSet {
  return PHRASES[language] ?? EN;
}

export interface VoiceVocabulary {
  highRisk: string[];
  showAll: string[];
  fleet: string[];
  vehicle: string[];
  acknowledge: string[];
}

/**
 * Recognition keywords. Native-script words are included for the languages
 * that the browser returns as native text even when the speaker mixes in
 * English terms (very common in Indian fleets).
 */
const VOCABULARY: Record<Language, VoiceVocabulary> = {
  en: {
    highRisk: ['high risk', 'high-risk', 'show high', 'risky vehicles'],
    showAll: ['show all', 'all vehicles', 'reset', 'clear filter'],
    fleet: ['fleet status', 'fleet', 'alerts', 'summary', 'status'],
    vehicle: ['status', 'check', 'inspect', 'details', 'report'],
    acknowledge: ['acknowledg', 'copy that', 'understood'],
  },
  hi: {
    highRisk: ['हाई रिस्क', 'उच्च जोखिम', 'खतरा', 'high risk'],
    showAll: ['सभी', 'सब दिखाओ', 'show all'],
    fleet: ['फ्लीट', 'बेड़ा', 'स्थिति', 'अलर्ट', 'fleet status'],
    vehicle: ['स्थिति', 'जाँच', 'जांच', 'रिपोर्ट', 'विवरण'],
    acknowledge: ['स्वीकार', 'ठीक है', 'समझ गया', 'acknowledged'],
  },
  hinglish: {
    highRisk: ['high risk', 'highrisk', 'khatra', 'risky'],
    showAll: ['sab dikhao', 'saari', 'show all', 'reset'],
    fleet: ['fleet status', 'fleet', 'alerts', 'summary', 'status'],
    vehicle: ['status', 'check', 'dikhao', 'report', 'details'],
    acknowledge: ['acknowledg', 'theek hai', 'samajh gaya', 'copy that'],
  },
  ta: {
    highRisk: ['அதிக ஆபத்து', 'ஆபத்து', 'high risk'],
    showAll: ['அனைத்து', 'எல்லா', 'show all'],
    fleet: ['பிளீட்', 'குழு', 'நிலை', 'எச்சரிக்கை', 'fleet status'],
    vehicle: ['நிலை', 'சரிபார்', 'அறிக்கை', 'விவரம்'],
    acknowledge: ['ஏற்றுக்கொள்', 'சரி', 'புரிந்தது', 'acknowledged'],
  },
  te: {
    highRisk: ['అధిక ప్రమాదం', 'ప్రమాదం', 'high risk'],
    showAll: ['అన్ని', 'అన్నీ', 'show all'],
    fleet: ['ఫ్లీట్', 'స్థితి', 'హెచ్చరిక', 'fleet status'],
    vehicle: ['స్థితి', 'పరిశీల', 'నివేదిక', 'వివరాలు'],
    acknowledge: ['అంగీకరించ', 'సరే', 'అర్థమైంది', 'acknowledged'],
  },
  pa: {
    highRisk: ['ਉੱਚ ਜੋਖਮ', 'ਜੋਖਮ', 'ਖਤਰਾ', 'high risk'],
    showAll: ['ਸਾਰੇ', 'ਸਭ', 'show all'],
    fleet: ['ਫਲੀਟ', 'ਸਥਿਤੀ', 'ਅਲਰਟ', 'fleet status'],
    vehicle: ['ਸਥਿਤੀ', 'ਜਾਂਚ', 'ਰਿਪੋਰਟ', 'ਵੇਰਵੇ'],
    acknowledge: ['ਮੰਨਿਆ', 'ਠੀਕ ਹੈ', 'ਸਮਝ ਗਿਆ', 'acknowledged'],
  },
};

export function vocabularyFor(language: Language): VoiceVocabulary {
  return VOCABULARY[language] ?? VOCABULARY.en;
}

/** Substring match against the vocabulary of the selected language. */
export function matchesVoiceIntent(
  transcript: string,
  language: Language,
  intent: keyof VoiceVocabulary,
): boolean {
  const text = transcript.toLowerCase();
  return vocabularyFor(language)[intent].some((word) => text.includes(word.toLowerCase()));
}
