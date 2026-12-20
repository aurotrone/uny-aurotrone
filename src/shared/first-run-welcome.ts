import type { AssistantHistoryMessage } from "../llm/types.js";
import { ASSISTANT_DISPLAY_CONTENT_FIELD } from "./assistant-display-content.js";
import {
  extractAssistantPhaseText,
  prepareAssistantTranscriptText,
} from "./chat-message-content.js";
import type { AuroHubRecommendation } from "./aurohub-recommendations.js";
import type { Locale } from "./control-ui-locale.js";

type FirstRunWelcomeCopy = {
  title: string;
  intro: string;
  fallback: string;
  question: string;
  matching: string;
  secondary: string;
  invitation: string;
};

const welcomeCopy = {
  en: {
    title: "Welcome to Aurotrone",
    intro:
      "Hey, I’m {name}, your Aurotrone agent. I can help directly or create other agents for you.",
    fallback:
      "You can connect apps like Notion, Granola, and Dropbox through AuroHub. Whatever you need, just ask me to install the plugin.",
    question: "What would you like help with?",
    matching: "I can work with a few apps already on your Mac:",
    secondary:
      "You can also connect apps like Gmail and Google Calendar through third-party plugins.",
    invitation: "If you’d rather skip installation, what would you like help with?",
  },
  "zh-CN": {
    title: "欢迎使用 Aurotrone",
    intro: "你好，我是 {name}，你的 Aurotrone 智能体。我可以直接帮你，也可以为你创建其他智能体。",
    fallback:
      "你可以通过 AuroHub 连接 Notion、Granola 和 Dropbox 等应用。你想用哪个应用，告诉我一声，我来安装对应的插件。",
    question: "你想让我帮你做什么？",
    matching: "我可以配合你 Mac 上已有的几个应用一起工作：",
    secondary: "你也可以通过第三方插件连接 Gmail 和 Google 日历等应用。",
    invitation: "如果你想先跳过安装，那你想让我帮你做什么？",
  },
  "zh-TW": {
    title: "歡迎使用 Aurotrone",
    intro:
      "你好，我是 {name}，你的 Aurotrone 代理程式。我可以直接幫你，也可以為你建立其他代理程式。",
    fallback:
      "你可以透過 AuroHub 連接 Notion、Granola 和 Dropbox 等 App。想用哪個 App，告訴我一聲，我就能幫你安裝對應的外掛程式。",
    question: "你想讓我幫忙做什麼？",
    matching: "我可以搭配你 Mac 上已有的幾個 App 一起工作：",
    secondary: "你也可以透過第三方外掛程式連接 Gmail 和 Google 日曆等 App。",
    invitation: "如果你想先略過安裝，那你想讓我幫忙做什麼？",
  },
  "pt-BR": {
    title: "Boas-vindas ao Aurotrone",
    intro:
      "Oi, sou {name}, seu agente do Aurotrone. Posso ajudar diretamente ou criar outros agentes para você.",
    fallback:
      "Você pode conectar aplicativos como Notion, Granola e Dropbox pelo AuroHub. É só me dizer de qual aplicativo você precisa e pedir que eu instale o plugin.",
    question: "Em que posso ajudar?",
    matching: "Posso trabalhar com alguns aplicativos que já estão no seu Mac:",
    secondary:
      "Você também pode conectar aplicativos como Gmail e Google Agenda usando plugins de terceiros.",
    invitation: "Se preferir pular a instalação, em que posso ajudar?",
  },
  de: {
    title: "Willkommen bei Aurotrone",
    intro:
      "Hallo, ich bin {name}, dein Aurotrone-Agent. Ich kann dir direkt helfen oder weitere Agenten für dich erstellen.",
    fallback:
      "Über AuroHub kannst du Apps wie Notion, Granola und Dropbox verbinden. Sag mir einfach, welches Plugin du brauchst, dann installiere ich es für dich.",
    question: "Wobei kann ich dir helfen?",
    matching: "Ich kann mit einigen Apps arbeiten, die schon auf deinem Mac sind:",
    secondary:
      "Über Plugins von Drittanbietern kannst du auch Apps wie Gmail und Google Kalender verbinden.",
    invitation: "Wenn du die Installation lieber überspringen möchtest: Wobei kann ich dir helfen?",
  },
  es: {
    title: "Te damos la bienvenida a Aurotrone",
    intro:
      "Hola, soy {name}, tu agente de Aurotrone. Puedo ayudarte directamente o crear otros agentes para ti.",
    fallback:
      "Puedes conectar aplicaciones como Notion, Granola y Dropbox a través de AuroHub. Solo tienes que pedirme que instale el plugin que necesites.",
    question: "¿En qué te gustaría que te ayudara?",
    matching: "Puedo trabajar con algunas aplicaciones que ya tienes en tu Mac:",
    secondary:
      "También puedes conectar aplicaciones como Gmail y Google Calendar con plugins de terceros.",
    invitation: "Si prefieres omitir la instalación, ¿en qué te gustaría que te ayudara?",
  },
  "ja-JP": {
    title: "Aurotrone へようこそ",
    intro:
      "こんにちは、Aurotrone エージェントの {name} です。私が直接お手伝いすることも、あなたのために別のエージェントを作ることもできます。",
    fallback:
      "AuroHub を使えば、Notion、Granola、Dropbox などのアプリと連携できます。使いたいアプリがあれば、プラグインのインストールを頼んでください。",
    question: "どんなことをお手伝いしましょうか？",
    matching: "お使いの Mac にすでにあるアプリのいくつかと連携できます。",
    secondary:
      "サードパーティ製のプラグインを使えば、Gmail や Google カレンダーなどのアプリとも連携できます。",
    invitation: "インストールせずに進める場合は、どんなことをお手伝いしましょうか？",
  },
  ko: {
    title: "Aurotrone에 오신 것을 환영합니다",
    intro:
      "안녕하세요, Aurotrone 에이전트 {name}예요. 제가 직접 도와드리거나 다른 에이전트를 만들어 드릴 수 있어요.",
    fallback:
      "AuroHub를 통해 Notion, Granola, Dropbox 같은 앱을 연결할 수 있어요. 어떤 앱이든 필요한 플러그인을 설치해 달라고 말씀해 주세요.",
    question: "무엇을 도와드릴까요?",
    matching: "Mac에 이미 있는 앱 몇 가지와 함께 작업할 수 있어요.",
    secondary: "서드 파티 플러그인을 사용하면 Gmail, Google 캘린더 같은 앱도 연결할 수 있어요.",
    invitation: "설치를 건너뛰고 싶다면, 무엇을 도와드릴까요?",
  },
  fr: {
    title: "Bienvenue sur Aurotrone",
    intro:
      "Bonjour, je m’appelle {name}, votre agent Aurotrone. Je peux vous aider directement ou créer d’autres agents pour vous.",
    fallback:
      "Vous pouvez connecter des applications comme Notion, Granola et Dropbox via AuroHub. Il suffit de me demander d’installer le plugin dont vous avez besoin.",
    question: "Comment puis-je vous aider ?",
    matching: "Je peux travailler avec quelques applications déjà présentes sur votre Mac :",
    secondary:
      "Vous pouvez aussi connecter des applications comme Gmail et Google Agenda grâce à des plugins tiers.",
    invitation: "Si vous préférez ignorer l’installation, comment puis-je vous aider ?",
  },
  hi: {
    title: "Aurotrone में आपका स्वागत है",
    intro:
      "नमस्ते, मेरा नाम {name} है। मैं आपका Aurotrone एजेंट हूँ। मैं सीधे आपकी मदद कर सकता हूँ या आपके लिए दूसरे एजेंट बना सकता हूँ।",
    fallback:
      "आप AuroHub के ज़रिए Notion, Granola और Dropbox जैसे ऐप कनेक्ट कर सकते हैं। आपको जिस भी प्लगइन की ज़रूरत हो, बस मुझसे उसे इंस्टॉल करने के लिए कहें।",
    question: "आपको किस काम में मदद चाहिए?",
    matching: "मैं आपके Mac पर पहले से मौजूद कुछ ऐप के साथ काम कर सकता हूँ:",
    secondary: "आप थर्ड-पार्टी प्लगइन के ज़रिए Gmail और Google Calendar जैसे ऐप भी कनेक्ट कर सकते हैं।",
    invitation: "अगर आप इंस्टॉल नहीं करना चाहते, तो बताएँ कि आपको किस काम में मदद चाहिए?",
  },
  ar: {
    title: "مرحبًا بك في Aurotrone",
    intro: "مرحبًا، أنا {name}، وكيلك في Aurotrone. يمكنني مساعدتك مباشرةً أو إنشاء وكلاء آخرين لك.",
    fallback:
      "يمكنك ربط تطبيقات مثل Notion وGranola وDropbox عبر AuroHub. ما عليك سوى أن تطلب مني تثبيت الإضافة التي تحتاج إليها.",
    question: "ما الذي تود أن أساعدك فيه؟",
    matching: "يمكنني العمل مع بعض التطبيقات الموجودة مسبقًا على جهاز Mac لديك:",
    secondary: "يمكنك أيضًا ربط تطبيقات مثل Gmail وتقويم Google باستخدام إضافات من جهات خارجية.",
    invitation: "إذا كنت تفضّل تخطي التثبيت، فما الذي تود أن أساعدك فيه؟",
  },
  it: {
    title: "Ti diamo il benvenuto su Aurotrone",
    intro:
      "Ciao, sono {name}, il tuo agente Aurotrone. Posso aiutarti direttamente o creare altri agenti per te.",
    fallback:
      "Puoi collegare app come Notion, Granola e Dropbox tramite AuroHub. Chiedimi pure di installare il plugin che ti serve.",
    question: "In cosa posso aiutarti?",
    matching: "Posso lavorare con alcune app già presenti sul tuo Mac:",
    secondary:
      "Puoi anche collegare app come Gmail e Google Calendar tramite plugin di terze parti.",
    invitation: "Se preferisci saltare l’installazione, in cosa posso aiutarti?",
  },
  tr: {
    title: "Aurotrone’a hoş geldin",
    intro:
      "Merhaba, ben {name}, Aurotrone ajanınım. Sana doğrudan yardımcı olabilir veya senin için başka ajanlar oluşturabilirim.",
    fallback:
      "AuroHub üzerinden Notion, Granola ve Dropbox gibi uygulamaları bağlayabilirsin. Hangi eklentiye ihtiyacın varsa onu yüklememi istemen yeterli.",
    question: "Hangi konuda yardım istersin?",
    matching: "Mac’inde zaten bulunan birkaç uygulamayla çalışabilirim:",
    secondary:
      "Üçüncü taraf eklentilerle Gmail ve Google Takvim gibi uygulamaları da bağlayabilirsin.",
    invitation: "Kurulumu atlamak istersen, hangi konuda yardım istersin?",
  },
  uk: {
    title: "Вітаю в Aurotrone",
    intro:
      "Привіт, я {name}, твій агент в Aurotrone. Можу допомогти тобі безпосередньо або створити для тебе інших агентів.",
    fallback:
      "Через AuroHub можна підключити такі програми, як Notion, Granola та Dropbox. Просто попроси мене встановити потрібний плагін.",
    question: "Із чим тобі допомогти?",
    matching: "Я можу працювати з кількома програмами, які вже є на твоєму Mac:",
    secondary:
      "За допомогою сторонніх плагінів можна також підключити такі програми, як Gmail і Google Календар.",
    invitation: "Якщо хочеш пропустити встановлення, із чим тобі допомогти?",
  },
  id: {
    title: "Selamat datang di Aurotrone",
    intro:
      "Halo, saya {name}, agen Aurotrone Anda. Saya bisa membantu secara langsung atau membuat agen lain untuk Anda.",
    fallback:
      "Anda bisa menghubungkan aplikasi seperti Notion, Granola, dan Dropbox melalui AuroHub. Apa pun yang Anda butuhkan, cukup minta saya memasang pluginnya.",
    question: "Apa yang bisa saya bantu?",
    matching: "Saya dapat bekerja dengan beberapa aplikasi yang sudah ada di Mac Anda:",
    secondary:
      "Anda juga bisa menghubungkan aplikasi seperti Gmail dan Google Kalender melalui plugin pihak ketiga.",
    invitation: "Jika Anda ingin melewati penginstalan, apa yang bisa saya bantu?",
  },
  pl: {
    title: "Witaj w Aurotrone",
    intro:
      "Cześć, mam na imię {name}. Jestem twoim agentem Aurotrone. Mogę ci pomóc bezpośrednio lub utworzyć dla ciebie innych agentów.",
    fallback:
      "Przez AuroHub możesz połączyć aplikacje takie jak Notion, Granola i Dropbox. Po prostu poproś mnie o zainstalowanie potrzebnej wtyczki.",
    question: "W czym mogę ci pomóc?",
    matching: "Mogę pracować z kilkoma aplikacjami, które masz już na swoim Macu:",
    secondary:
      "Za pomocą wtyczek innych firm możesz też połączyć aplikacje takie jak Gmail i Kalendarz Google.",
    invitation: "Jeśli wolisz pominąć instalację, w czym mogę ci pomóc?",
  },
  th: {
    title: "ยินดีต้อนรับสู่ Aurotrone",
    intro: "สวัสดี ฉันชื่อ {name} เป็นเอเจนต์ Aurotrone ของคุณ ฉันช่วยคุณได้โดยตรงหรือจะสร้างเอเจนต์อื่นให้คุณก็ได้",
    fallback:
      "คุณเชื่อมต่อแอปอย่าง Notion, Granola และ Dropbox ผ่าน AuroHub ได้ อยากใช้แอปไหนก็บอกให้ฉันติดตั้งปลั๊กอินที่ต้องการได้เลย",
    question: "อยากให้ฉันช่วยเรื่องอะไรบ้าง",
    matching: "ฉันทำงานร่วมกับแอปบางตัวที่มีอยู่แล้วบน Mac ของคุณได้:",
    secondary: "คุณยังเชื่อมต่อแอปอย่าง Gmail และ Google ปฏิทินผ่านปลั๊กอินของบุคคลที่สามได้ด้วย",
    invitation: "ถ้าอยากข้ามการติดตั้งไปก่อน อยากให้ฉันช่วยเรื่องอะไรบ้าง",
  },
  vi: {
    title: "Chào mừng bạn đến với Aurotrone",
    intro:
      "Chào bạn, mình là {name}, tác nhân Aurotrone của bạn. Mình có thể giúp bạn trực tiếp hoặc tạo các tác nhân khác cho bạn.",
    fallback:
      "Bạn có thể kết nối các ứng dụng như Notion, Granola và Dropbox qua AuroHub. Bạn cần plugin nào thì cứ bảo mình cài nhé.",
    question: "Bạn muốn mình giúp việc gì?",
    matching: "Mình có thể làm việc với một số ứng dụng đã có sẵn trên máy Mac của bạn:",
    secondary:
      "Bạn cũng có thể kết nối các ứng dụng như Gmail và Lịch Google qua các plugin của bên thứ ba.",
    invitation: "Nếu bạn muốn bỏ qua việc cài đặt, bạn muốn mình giúp việc gì?",
  },
  nl: {
    title: "Welkom bij Aurotrone",
    intro:
      "Hoi, ik ben {name}, je Aurotrone-agent. Ik kan je direct helpen of andere agents voor je maken.",
    fallback:
      "Via AuroHub kun je apps zoals Notion, Granola en Dropbox koppelen. Vraag me gewoon om de plugin te installeren die je nodig hebt.",
    question: "Waar wil je hulp bij?",
    matching: "Ik kan werken met een paar apps die al op je Mac staan:",
    secondary: "Je kunt ook apps zoals Gmail en Google Agenda koppelen met plugins van derden.",
    invitation: "Sla je de installatie liever over, waar wil je dan hulp bij?",
  },
  fa: {
    title: "به Aurotrone خوش آمدید",
    intro:
      "سلام، من {name} هستم، عامل Aurotrone شما. می‌توانم مستقیماً کمکتان کنم یا برایتان عامل‌های دیگری بسازم.",
    fallback:
      "از طریق AuroHub می‌توانید برنامه‌هایی مثل Notion، Granola و Dropbox را متصل کنید. هر افزونه‌ای که لازم دارید، کافی است از من بخواهید آن را نصب کنم.",
    question: "دوست دارید در چه کاری کمکتان کنم؟",
    matching: "می‌توانم با چند برنامه‌ای که از قبل روی مک شما هستند کار کنم:",
    secondary:
      "با افزونه‌های شخص ثالث می‌توانید برنامه‌هایی مثل Gmail و تقویم Google را هم متصل کنید.",
    invitation: "اگر ترجیح می‌دهید نصب را رد کنید، دوست دارید در چه کاری کمکتان کنم؟",
  },
  ru: {
    title: "Добро пожаловать в Aurotrone",
    intro:
      "Здравствуйте, я {name}, ваш агент в Aurotrone. Я могу помочь вам напрямую или создать для вас других агентов.",
    fallback:
      "Через AuroHub можно подключить такие приложения, как Notion, Granola и Dropbox. Просто попросите меня установить нужный плагин.",
    question: "С чем вам помочь?",
    matching: "Я могу работать с несколькими приложениями, которые уже есть на вашем Mac:",
    secondary:
      "С помощью сторонних плагинов можно также подключить такие приложения, как Gmail и Google Календарь.",
    invitation: "Если хотите пропустить установку, с чем вам помочь?",
  },
  sv: {
    title: "Välkommen till Aurotrone",
    intro:
      "Hej, jag heter {name} och är din Aurotrone-agent. Jag kan hjälpa dig direkt eller skapa andra agenter åt dig.",
    fallback:
      "Via AuroHub kan du ansluta appar som Notion, Granola och Dropbox. Be mig bara installera det insticksprogram du behöver.",
    question: "Vad vill du ha hjälp med?",
    matching: "Jag kan arbeta med några appar som redan finns på din Mac:",
    secondary:
      "Du kan också ansluta appar som Gmail och Google Kalender med insticksprogram från tredje part.",
    invitation: "Om du hellre hoppar över installationen, vad vill du ha hjälp med?",
  },
  ca: {
    title: "Et donem la benvinguda a Aurotrone",
    intro:
      "Hola, soc {name}, el teu agent d’Aurotrone. Puc ajudar-te directament o crear altres agents per a tu.",
    fallback:
      "Pots connectar aplicacions com Notion, Granola i Dropbox a través de AuroHub. Només cal que em demanis que instal·li el connector que necessitis.",
    question: "En què t’agradaria que t’ajudés?",
    matching: "Puc treballar amb algunes aplicacions que ja tens al teu Mac:",
    secondary:
      "També pots connectar aplicacions com Gmail i Google Calendar amb connectors de tercers.",
    invitation: "Si prefereixes ometre la instal·lació, en què t’agradaria que t’ajudés?",
  },
} satisfies Record<Locale, FirstRunWelcomeCopy>;

export const AURO_IDENTITY = {
  name: "Auro",
  avatar:
    "data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTAyNCIgaGVpZ2h0PSIxMDI0IiB2aWV3Qm94PSIwIDAgMTIwIDEyMCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY29yYWwiIHgxPSIxNSIgeTE9IjEwIiB4Mj0iMTAwIiB5Mj0iMTEwIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIHN0b3AtY29sb3I9IiNmZjRkNGQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjZTQzZDM2Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KICA8ZyB0cmFuc2Zvcm09InRyYW5zbGF0ZSgwIDIpIj4KICAgIDxwYXRoIGQ9Ik02MCAxMCBDMzAgMTAgMTUgMzUgMTUgNTUgQzE1IDc1IDMwIDk1IDQ1IDEwMCBMNDUgMTEwIEw1NSAxMTAgTDU1IDEwMCBDNTUgMTAwIDYwIDEwMiA2NSAxMDAgTDY1IDExMCBMNzUgMTEwIEw3NSAxMDAgQzkwIDk1IDEwNSA3NSAxMDUgNTUgQzEwNSAzNSA5MCAxMCA2MCAxMFoiIGZpbGw9InVybCgjY29yYWwpIi8+CiAgICA8cGF0aCBkPSJNMjAgNDUgQzUgNDAgMCA1MCA1IDYwIEMxMCA3MCAyMCA2NSAyNSA1NSBDMjggNDggMjUgNDUgMjAgNDVaIiBmaWxsPSJ1cmwoI2NvcmFsKSIvPgogICAgPHBhdGggZD0iTTEwMCA0NSBDMTE1IDQwIDEyMCA1MCAxMTUgNjAgQzExMCA3MCAxMDAgNjUgOTUgNTUgQzkyIDQ4IDk1IDQ1IDEwMCA0NVoiIGZpbGw9InVybCgjY29yYWwpIi8+CiAgICA8cGF0aCBkPSJNNDUgMTUgUTM1IDUgMzAgOCBNNzUgMTUgUTg1IDUgOTAgOCIgc3Ryb2tlPSIjZmY0ZDRkIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPGNpcmNsZSBjeD0iNDUiIGN5PSIzNSIgcj0iNiIgZmlsbD0iIzA1MDgxMCIvPgogICAgPGNpcmNsZSBjeD0iNzUiIGN5PSIzNSIgcj0iNiIgZmlsbD0iIzA1MDgxMCIvPgogICAgPGNpcmNsZSBjeD0iNDYiIGN5PSIzNCIgcj0iMi41IiBmaWxsPSIjMDBlNWNjIi8+CiAgICA8Y2lyY2xlIGN4PSI3NiIgY3k9IjM0IiByPSIyLjUiIGZpbGw9IiMwMGU1Y2MiLz4KICA8L2c+Cjwvc3ZnPgo=",
} as const;

export function firstRunWelcomeCopy(locale: Locale, agentName: string): FirstRunWelcomeCopy {
  const copy = welcomeCopy[locale];
  return {
    ...copy,
    title: `🦞 ${copy.title}`,
    intro: copy.intro.replace("{name}", () => agentName),
  };
}

export function firstRunWelcomePrompt(copy: FirstRunWelcomeCopy, hasCards: boolean): string {
  return [
    "Do not use tools. Reply with the following welcome message verbatim in plain text. Preserve its language and paragraph breaks. Do not add markup or any other text.",
    copy.intro,
    ...(hasCards
      ? [copy.matching, copy.secondary, copy.invitation]
      : [copy.fallback, copy.question]),
  ].join("\n\n");
}

export function withFirstRunWelcomeCards<T extends AssistantHistoryMessage>(
  message: T,
  matching: string,
  cards: AuroHubRecommendation[],
): T {
  if (!cards.length || message.stopReason !== "stop") {
    return message;
  }
  const text = prepareAssistantTranscriptText(message, extractAssistantPhaseText(message));
  if (!text?.trim()) {
    return message;
  }
  const paragraphs = text.split(/(\r?\n[ \t]*\r?\n)/u);
  const anchor = paragraphs.findIndex((paragraph) => paragraph.trim() === matching);
  const before = anchor < 0 ? text : paragraphs.slice(0, anchor + 1).join("");
  const after = anchor < 0 ? "" : paragraphs.slice(anchor + 2).join("");
  return {
    ...message,
    [ASSISTANT_DISPLAY_CONTENT_FIELD]: [
      { type: "text", text: before },
      ...cards,
      ...(after ? [{ type: "text", text: after }] : []),
    ],
  };
}
