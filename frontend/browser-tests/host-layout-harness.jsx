import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { AdminControls } from '../src/components/AdminControls';
import { HostQuestionLayout } from '../src/components/HostQuestionLayout';
import { HostQuestionStatus } from '../src/components/HostQuestionStatus';
import App from '../src/App';
import '../src/index.css';

// All names, question copy and media below are synthetic, not a private pack.
const root = createRoot(document.getElementById('root'));
const players = [
  {
    role: 'player', group_id: 'approved', online: true, pending: false,
    participants: [{ id: 'anna', name: 'Анна' }, { id: 'boris', name: 'Борис' }],
  },
  {
    role: 'player', group_id: 'pending', online: true, pending: true,
    participants: [{ id: 'vera', name: 'Вера' }, { id: 'gleb', name: 'Глеб' }],
  },
];
const personalQuestions = {
  questions: [{ id: 'synthetic-personal', text: 'Какой вымышленный город вы бы посетили?', asked: false }],
  participants: [{ participant_id: 'anna', name: 'Анна', online: true, asked_count: 0 }],
};
const paragraph = 'Это синтетический длинный вопрос для проверки чтения. Ведущий видит весь текст, а табло, медиапульт и основные действия остаются в правой колонке. При раскрытии служебных разделов страница прокручивается целиком.';
const noop = () => {};

function appSnapshot({ spinMode = 'tv', spinning = false, phase = 'QUESTION_READING', intro, introHtml, resources = true, questionParagraphs = 24 } = {}) {
  return {
    gameState: {
      phase, intro, score: { znatoki: 2, tv: 3 }, used_questions: [1, 2], current_sector: 3,
      question_types: Array(13).fill('normal'), is_spinning: spinning,
      round: { kind: 'normal', sector: 3, respondent: null, answer_timer_segment: 'base' },
      team: {
        captain: resources ? { participant_id: 'anna', name: 'Анна' } : null,
        earned_minutes: resources ? 2 : 0, credit: { used: false, debt: false },
      },
      timer: { segment: 'base', generation: 1 },
      shared_media: null,
      logs: ['Синтетическая игра началась', 'Вопрос открыт'],
    },
    gameSettings: { volume: 0.55, spin_mode: spinMode },
    players: [
      {
        ...players[0],
        participants: [...players[0].participants, ...['Виктор', 'Дарья', 'Елена', 'Фёдор'].map((name, i) => ({ id: `synthetic-${i}`, name }))],
      },
      players[1],
    ],
    myRole: 'admin', myName: 'Тестовый ведущий', myGroupId: null,
    packInfo: { intro_html: introHtml, question_titles: Array(13).fill('Синтетический вопрос') },
    personalQuestions,
    adminQuestion: {
      sector: 3, kind: 'normal', title: 'Синтетический вопрос для ведущего', author: 'Тестовый редактор',
      question_html: Array.from({ length: questionParagraphs }, () => `<p data-testid="actual-question-paragraph">${paragraph}</p>`).join(''),
      answer_html: '<p>Проверяется реальная компоновка приложения.</p>',
      sources_html: '<p>Синтетические данные browser harness.</p>',
      media: [],
      author_media: {
        media_id: 'synthetic-author', type: 'image', presentation_kind: 'author',
        name: 'Автор вопроса', author_name: 'Тестовый редактор', author_city: 'Тестовый город', has_photo: false,
      },
    },
    currentGameMode: 'regular', gameModeLoading: false, adminAward: null,
    isConnected: true, hasJoined: true, isPending: false, sessionNotice: '', notifications: [],
    addNotification: noop, dismissNotification: noop, changeCurrentGameMode: noop, logout: noop,
  };
}

function HostHarness({ phase = 'QUESTION_READING', mediaHeight = 120, questionParagraphs = 24, resources = false }) {
  const gameState = {
    phase,
    score: { znatoki: 2, tv: 3 },
    used_questions: [1, 2],
    current_sector: 3,
    question_types: Array(13).fill('normal'),
    round: { kind: 'normal', sector: 3, respondent: null, answer_timer_segment: 'base' },
    team: {
      captain: resources ? { participant_id: 'anna', name: 'Анна' } : null,
      earned_minutes: resources ? 2 : 0,
      credit: { used: resources, debt: resources },
    },
    timer: { segment: 'base', generation: 1 },
    shared_media: { media_id: 'synthetic-preview', type: 'image' },
    logs: ['Синтетическая игра началась', 'Вопрос открыт'],
  };

  return (
    <div style={{ padding: 16, background: '#020617', color: '#e2e8f0', minHeight: '100vh' }}>
      <header style={{ maxWidth: 1440, margin: '0 auto 24px' }}>
        <h1 style={{ fontSize: 20, fontWeight: 700 }}>Пульт ведущего · синтетический пример</h1>
        <p style={{ fontSize: 12, color: '#94a3b8' }}>Проверка компоновки без подключения к игре</p>
      </header>
      <HostQuestionLayout sidebar={(
        <AdminControls
          gameState={gameState}
          gameSettings={{ volume: 0.55 }}
          players={players}
          personalQuestions={personalQuestions}
          discussionRemaining={42}
          onTenSeconds={() => {}}
          stopAllSounds={() => {}}
          addNotification={() => {}}
          currentGameMode="regular"
          gameModeLoading={false}
          onGameModeChange={() => {}}
          questionMode
          statusPanel={<HostQuestionStatus gameState={gameState} />}
          mediaPanel={(
            <section aria-label="Синтетический медиапульт" style={{ border: '1px solid #334155', borderRadius: 8, padding: 8 }}>
              <h2 style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Превью ведущего</h2>
              <div
                data-testid="synthetic-media"
                style={{ height: mediaHeight, display: 'grid', placeItems: 'center', borderRadius: 6, background: 'linear-gradient(135deg, #155e75, #312e81)', fontSize: 14 }}
              >
                Синтетическое изображение
              </div>
              <button type="button" style={{ width: '100%', marginTop: 8, borderRadius: 4, padding: 6, background: '#1d4ed8', fontSize: 12 }}>
                Показать игрокам
              </button>
            </section>
          )}
        />
      )}>
        <article
          aria-label="Текст вопроса"
          style={{ minWidth: 0, padding: 24, border: '1px solid #334155', borderRadius: 12, background: '#0f172a' }}
        >
          <p style={{ fontSize: 12, color: '#94a3b8', marginBottom: 12 }}>Автор: тестовый редактор · Сектор 3</p>
          <h2 style={{ fontSize: 24, fontWeight: 700, marginBottom: 16 }}>Длинный вопрос и свободная прокрутка</h2>
          {Array.from({ length: questionParagraphs }, (_, index) => (
            <p key={index} data-testid="question-paragraph" style={{ fontSize: 20, lineHeight: 1.6, marginBottom: 20 }}>
              {paragraph}
            </p>
          ))}
          <h3 style={{ fontSize: 20, fontWeight: 700 }}>Ответ и источники</h3>
          <p style={{ fontSize: 20, lineHeight: 1.6 }}>Проверяется только компоновка интерфейса.</p>
        </article>
      </HostQuestionLayout>
    </div>
  );
}

window.componentTest = {
  render(options = {}) { flushSync(() => root.render(<HostHarness {...options} />)); },
  renderApp(options = {}) {
    flushSync(() => {
      window.hostLayoutSession = appSnapshot(options);
      window.dispatchEvent(new Event('host-layout-session'));
      root.render(<App entrypoint="admin" />);
    });
  },
  unmount() { flushSync(() => root.unmount()); },
};
window.componentTest.render();
