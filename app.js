const STORAGE_KEY = "heard-words-progress-v1";
const SETTINGS_KEY = "heard-words-settings-v1";
const DAY = 24 * 60 * 60 * 1000;

const defaultSettings = {
  batchSize: 10,
  dailyGoal: 10,
  speechRate: 0.72,
  autoPlay: true,
};

let settings = loadJson(SETTINGS_KEY, defaultSettings);
let progress = loadJson(STORAGE_KEY, {
  words: {},
  activity: {},
});

let session = null;
let speechVoices = [];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const screens = {
  home: $("#home-screen"),
  quiz: $("#quiz-screen"),
  summary: $("#summary-screen"),
};

function loadJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value && typeof value === "object" ? { ...fallback, ...value } : fallback;
  } catch {
    return fallback;
  }
}

function saveProgress() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function showScreen(name) {
  Object.entries(screens).forEach(([key, screen]) => {
    screen.classList.toggle("active", key === name);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getWordState(word) {
  return progress.words[word.word] || {
    attempts: 0,
    correct: 0,
    wrong: 0,
    level: 0,
    due: 0,
  };
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function queueForMode(mode) {
  const now = Date.now();
  const newWords = WORDS.filter((word) => getWordState(word).attempts === 0);
  const wrongWords = WORDS.filter((word) => getWordState(word).wrong > 0);
  const dueWords = WORDS.filter((word) => {
    const state = getWordState(word);
    return state.attempts > 0 && state.due <= now;
  });

  if (mode === "new") return shuffle(newWords);
  if (mode === "wrong") {
    return shuffle(wrongWords).sort(
      (a, b) => getWordState(b).wrong - getWordState(a).wrong,
    );
  }
  if (mode === "review") return shuffle(dueWords);

  const priority = [
    ...shuffle(wrongWords),
    ...shuffle(dueWords),
    ...shuffle(newWords),
  ];
  return [...new Map(priority.map((word) => [word.word, word])).values()];
}

function startSession(mode = "smart", customQueue = null) {
  let queue = customQueue || queueForMode(mode);
  if (!queue.length && mode !== "smart") queue = queueForMode("smart");
  if (!queue.length) queue = shuffle(WORDS);
  queue = queue.slice(0, settings.batchSize);

  session = {
    mode,
    queue,
    index: 0,
    correct: 0,
    wrongWords: [],
    listens: 0,
    answered: false,
  };
  $("#quiz-mode-label").textContent =
    { smart: "今日练习", new: "认识新词", review: "智能复习", wrong: "错题强化" }[mode] ||
    "再次练习";
  $("#question-total").textContent = queue.length;
  showScreen("quiz");
  renderQuestion();
}

function currentWord() {
  return session.queue[session.index];
}

function renderQuestion() {
  const word = currentWord();
  session.answered = false;
  $("#question-number").textContent = session.index + 1;
  $("#quiz-progress").style.width = `${(session.index / session.queue.length) * 100}%`;
  $("#word-meaning").textContent = word.zh;
  $("#word-definition").textContent = word.definition;
  $("#letter-count").textContent = `${word.word.length} 个字母`;
  $("#answer-input").value = "";
  $("#answer-input").disabled = false;
  $(".submit-button").disabled = false;
  $("#hint-button").disabled = false;
  $("#feedback").className = "feedback";
  $("#answer-input").focus({ preventScroll: true });
  if (settings.autoPlay) window.setTimeout(speakCurrentWord, 380);
}

function speakCurrentWord() {
  if (!session || !currentWord()) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(currentWord().word);
  utterance.lang = "en-US";
  utterance.rate = Number(settings.speechRate);
  const preferred = speechVoices.find(
    (voice) => voice.lang === "en-US" && /Samantha|Ava|Google US English/i.test(voice.name),
  );
  if (preferred) utterance.voice = preferred;
  utterance.onstart = () => $("#sound-button").classList.add("playing");
  utterance.onend = () => $("#sound-button").classList.remove("playing");
  utterance.onerror = () => $("#sound-button").classList.remove("playing");
  session.listens += 1;
  window.speechSynthesis.speak(utterance);
}

function checkAnswer(event) {
  event.preventDefault();
  if (!session || session.answered) return;
  const answer = $("#answer-input").value.trim().toLowerCase();
  if (!answer) {
    $("#answer-input").focus();
    return;
  }

  const word = currentWord();
  const isCorrect = answer === word.word.toLowerCase();
  session.answered = true;
  $("#answer-input").disabled = true;
  $(".submit-button").disabled = true;
  $("#hint-button").disabled = true;
  recordAnswer(word, isCorrect);
  showFeedback(word, isCorrect);
}

function recordAnswer(word, isCorrect) {
  const state = getWordState(word);
  state.attempts += 1;
  state.lastSeen = Date.now();
  if (isCorrect) {
    state.correct += 1;
    state.level = Math.min(5, state.level + 1);
    state.wrong = Math.max(0, state.wrong - 1);
    const intervals = [1, 2, 4, 8, 16, 30];
    state.due = Date.now() + intervals[state.level] * DAY;
    session.correct += 1;
  } else {
    state.wrong += 1;
    state.level = 0;
    state.due = Date.now() + 10 * 60 * 1000;
    session.wrongWords.push(word);
  }
  progress.words[word.word] = state;
  const key = todayKey();
  progress.activity[key] = (progress.activity[key] || 0) + 1;
  saveProgress();
}

function showFeedback(word, isCorrect) {
  const feedback = $("#feedback");
  feedback.className = `feedback visible${isCorrect ? "" : " wrong"}`;
  $("#feedback-symbol").textContent = isCorrect ? "✓" : "×";
  $("#feedback-heading").textContent = isCorrect ? "拼对了" : "先记住这一次";
  $("#correct-spelling").textContent = word.word;
  $("#word-example").textContent = word.example;
  $("#word-example-zh").textContent = word.exampleZh;
  $("#next-button").focus({ preventScroll: true });
}

function nextQuestion() {
  if (!session) return;
  session.index += 1;
  if (session.index >= session.queue.length) {
    finishSession();
  } else {
    renderQuestion();
  }
}

function finishSession() {
  $("#summary-score").textContent = session.correct;
  $("#summary-total").textContent = session.queue.length;
  $("#summary-wrong").textContent = session.wrongWords.length;
  $("#summary-listens").textContent = session.listens;
  $("#retry-wrong").hidden = session.wrongWords.length === 0;
  $("#quiz-progress").style.width = "100%";
  showScreen("summary");
}

function calculateStreak() {
  let streak = 0;
  const date = new Date();
  while (progress.activity[todayKey(date)] > 0) {
    streak += 1;
    date.setDate(date.getDate() - 1);
  }
  return streak;
}

function updateDashboard() {
  const newCount = WORDS.filter((word) => getWordState(word).attempts === 0).length;
  const wrongCount = WORDS.filter((word) => getWordState(word).wrong > 0).length;
  const reviewCount = WORDS.filter((word) => {
    const state = getWordState(word);
    return state.attempts > 0 && state.due <= Date.now();
  }).length;
  const today = progress.activity[todayKey()] || 0;

  $("#word-total").textContent = WORDS.length;
  $("#new-count").textContent = newCount;
  $("#wrong-count").textContent = wrongCount;
  $("#review-count").textContent = reviewCount;
  $("#today-count").textContent = today;
  $("#daily-goal").textContent = settings.dailyGoal;
  $("#daily-progress").style.width = `${Math.min(100, (today / settings.dailyGoal) * 100)}%`;
  $("#streak-count").textContent = calculateStreak();
}

function openSettings() {
  $("#batch-size").value = settings.batchSize;
  $("#goal-size").value = settings.dailyGoal;
  $("#speech-rate").value = settings.speechRate;
  $("#auto-play").checked = settings.autoPlay;
  $("#settings-dialog").showModal();
}

function bindSettings() {
  $("#batch-size").addEventListener("change", (event) => {
    settings.batchSize = Number(event.target.value);
    saveSettings();
  });
  $("#goal-size").addEventListener("change", (event) => {
    settings.dailyGoal = Number(event.target.value);
    saveSettings();
    updateDashboard();
  });
  $("#speech-rate").addEventListener("change", (event) => {
    settings.speechRate = Number(event.target.value);
    saveSettings();
  });
  $("#auto-play").addEventListener("change", (event) => {
    settings.autoPlay = event.target.checked;
    saveSettings();
  });
}

$("#smart-start").addEventListener("click", () => startSession("smart"));
$$(".mode-card").forEach((button) =>
  button.addEventListener("click", () => startSession(button.dataset.mode)),
);
$("#sound-button").addEventListener("click", speakCurrentWord);
$("#answer-form").addEventListener("submit", checkAnswer);
$("#next-button").addEventListener("click", nextQuestion);
$("#hint-button").addEventListener("click", () => {
  const word = currentWord().word;
  $("#answer-input").placeholder = `${word[0]}${" ·".repeat(word.length - 1)}`;
  $("#answer-input").focus();
});
$("#quiz-back").addEventListener("click", () => {
  window.speechSynthesis.cancel();
  updateDashboard();
  showScreen("home");
});
$("#brand-button").addEventListener("click", () => {
  updateDashboard();
  showScreen("home");
});
$("#settings-button").addEventListener("click", openSettings);
$("#summary-home").addEventListener("click", () => {
  updateDashboard();
  showScreen("home");
});
$("#retry-wrong").addEventListener("click", () => {
  const retryQueue = [...new Map(session.wrongWords.map((word) => [word.word, word])).values()];
  startSession("retry", retryQueue);
});
$("#reset-progress").addEventListener("click", () => {
  if (!window.confirm("确定清空这台设备上的全部学习记录吗？")) return;
  progress = { words: {}, activity: {} };
  saveProgress();
  updateDashboard();
  $("#settings-dialog").close();
});

bindSettings();
updateDashboard();

function loadVoices() {
  speechVoices = window.speechSynthesis.getVoices();
}

loadVoices();
window.speechSynthesis.addEventListener("voiceschanged", loadVoices);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("./service-worker.js").catch(() => {});
}
