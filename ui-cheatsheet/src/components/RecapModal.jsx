import { useReducer } from 'react'
import parse from 'html-react-parser'
import { getCategoryColor } from '../constants'

const SCOPE_KEY = 'recapScope'
const QUIZ_KEY = 'recapQuiz'

// Stable identity, so React calls it only on mount and focus is not stolen on every render.
const focusOnMount = el => el?.focus()

const readSetting = (key, fallback) => {
  try {
    const saved = localStorage.getItem(key)
    return saved === null ? fallback : JSON.parse(saved)
  } catch {
    return fallback
  }
}

// Deck order is also the `a` cycle order.
const SCOPES = [
  ['daily', '◆ Daily', 'Commands used in a day-to-day workflow'],
  ['core', '★ Core', 'The core commands worth recapping'],
  ['all', 'All', 'Every command in the cheatsheet'],
]

const inScope = {
  daily: item => item.daily,
  core: item => item.recap,
  all: () => true,
}

/** Unknown cards of the chosen deck, in cheatsheet order. */
const buildQueue = (data, knownItems, scope) =>
  data
    .filter(item => !knownItems.has(item.id) && (inScope[scope] ?? inScope.daily)(item))
    .map(item => item.id)

function init({ data, knownItems }) {
  const scope = readSetting(SCOPE_KEY, 'daily')
  const queue = buildQueue(data, knownItems, scope)
  return {
    scope,
    quiz: readSetting(QUIZ_KEY, false),
    queue,
    total: queue.length,
    revealed: false,
    streak: 0,
    knownCount: 0,
    history: [],
  }
}

// Every step stores what it removed so `u` can put it back.
const snapshot = (state, markedIds) => ({
  queue: state.queue,
  streak: state.streak,
  knownCount: state.knownCount,
  markedIds,
})

function reducer(state, action) {
  switch (action.type) {
    case 'KNOW':
      return {
        ...state,
        history: [...state.history, snapshot(state, [state.queue[0]])],
        queue: state.queue.slice(1),
        revealed: false,
        streak: state.streak + 1,
        knownCount: state.knownCount + 1,
      }
    case 'AGAIN': {
      const [current, ...rest] = state.queue
      return {
        ...state,
        history: [...state.history, snapshot(state, [])],
        queue: [...rest, current],
        revealed: false,
        streak: 0,
      }
    }
    case 'DROP_SECTION': {
      // payload: ids of the current section; `markedIds` are the ones that became known.
      const drop = new Set(action.payload)
      return {
        ...state,
        history: [...state.history, snapshot(state, action.markedIds)],
        queue: state.queue.filter(id => !drop.has(id)),
        revealed: false,
        knownCount: state.knownCount + action.markedIds.length,
      }
    }
    case 'UNDO': {
      const last = state.history.at(-1)
      if (!last) return state
      return {
        ...state,
        queue: last.queue,
        streak: last.streak,
        knownCount: last.knownCount,
        revealed: false,
        history: state.history.slice(0, -1),
      }
    }
    case 'REVEAL':
      return { ...state, revealed: true }
    case 'TOGGLE_QUIZ':
      return { ...state, quiz: !state.quiz, revealed: false }
    case 'RESTART':
      return {
        ...state,
        scope: action.scope,
        queue: action.queue,
        total: action.queue.length,
        revealed: false,
        streak: 0,
        knownCount: 0,
        history: [],
      }
    default:
      return state
  }
}

function Kbd({ children }) {
  return (
    <kbd className="rounded-sm border border-gray-300 bg-gray-100 px-1 font-mono text-[10px] text-gray-600 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-300">
      {children}
    </kbd>
  )
}

export default function RecapModal({ data, knownItems, onMarkKnown, onUnmarkKnown, onClose }) {
  const [state, dispatch] = useReducer(reducer, { data, knownItems }, init)
  const { scope, quiz, queue, total, revealed, streak, knownCount, history } = state

  const itemsById = new Map(data.map(item => [item.id, item]))
  const current = queue.length > 0 ? itemsById.get(queue[0]) : null
  const showKeys = !quiz || revealed
  const done = total - queue.length
  const sectionIds = current
    ? queue.filter(id => itemsById.get(id).category === current.category)
    : []

  const know = () => {
    if (!current) return
    if (quiz && !revealed) return dispatch({ type: 'REVEAL' })
    onMarkKnown([current.id])
    dispatch({ type: 'KNOW' })
  }
  const again = () => {
    if (!current) return
    if (quiz && !revealed) return dispatch({ type: 'REVEAL' })
    dispatch({ type: 'AGAIN' })
  }
  const knowSection = () => {
    if (!current) return
    onMarkKnown(sectionIds)
    dispatch({ type: 'DROP_SECTION', payload: sectionIds, markedIds: sectionIds })
  }
  const skipSection = () => {
    if (!current) return
    dispatch({ type: 'DROP_SECTION', payload: sectionIds, markedIds: [] })
  }
  const undo = () => {
    const last = history.at(-1)
    if (!last) return
    if (last.markedIds.length > 0) onUnmarkKnown(last.markedIds)
    dispatch({ type: 'UNDO' })
  }
  const restart = nextScope => {
    localStorage.setItem(SCOPE_KEY, JSON.stringify(nextScope))
    // knownItems is the live set from App, so cards marked this session stay out.
    dispatch({ type: 'RESTART', scope: nextScope, queue: buildQueue(data, knownItems, nextScope) })
  }
  const toggleQuiz = () => {
    localStorage.setItem(QUIZ_KEY, JSON.stringify(!quiz))
    dispatch({ type: 'TOGGLE_QUIZ' })
  }

  const handleKeyDown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    // Let focused buttons handle their own activation keys.
    if (event.target.tagName === 'BUTTON' && (event.key === ' ' || event.key === 'Enter')) return
    const actions = {
      j: know,
      ArrowRight: know,
      Enter: know,
      k: again,
      ArrowLeft: again,
      ' ': () => (quiz && !revealed ? dispatch({ type: 'REVEAL' }) : know()),
      s: knowSection,
      n: skipSection,
      u: undo,
      h: toggleQuiz,
      a: () => {
        const index = SCOPES.findIndex(([value]) => value === scope)
        restart(SCOPES[(index + 1) % SCOPES.length][0])
      },
      Escape: onClose,
      q: onClose,
    }
    const action = actions[event.key]
    if (!action) return
    event.preventDefault()
    action()
  }

  const btn =
    'rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500'

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-gray-950/40 px-3 py-8 backdrop-blur-xs sm:items-center"
      onClick={onClose}
    >
      <section
        ref={focusOnMount}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onClick={event => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="recap-title"
        className="w-full max-w-xl overflow-hidden rounded-lg border border-gray-200 bg-white shadow-2xl outline-hidden dark:border-gray-700 dark:bg-gray-800"
      >
        <header className="flex items-center gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <div className="min-w-0 flex-1">
            <h2 id="recap-title" className="text-base font-semibold text-gray-900 dark:text-white">
              Quick recap
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {done}/{total} · {knownCount} known
              {streak >= 3 && <span className="ml-1">· 🔥 {streak}</span>}
            </p>
          </div>
          <div
            role="group"
            aria-label="Recap deck"
            className="flex rounded-md bg-gray-100 p-0.5 text-xs dark:bg-gray-700"
          >
            {SCOPES.map(([value, label, description]) => (
              <button
                key={value}
                type="button"
                aria-pressed={scope === value}
                title={description}
                onClick={() => restart(value)}
                className={`rounded-sm px-2 py-1 transition-colors ${scope === value ? 'bg-white text-gray-900 shadow-xs dark:bg-gray-900 dark:text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={quiz}
            onClick={toggleQuiz}
            className={`rounded-md px-2 py-1 text-xs transition-colors ${quiz ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200' : 'bg-gray-100 text-gray-600 hover:text-gray-900 dark:bg-gray-700 dark:text-gray-300 dark:hover:text-white'}`}
            title="Hide the keys until you reveal them (h)"
          >
            Quiz
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-100"
            aria-label="Close recap"
            title="Close (Esc)"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        </header>

        <div
          className="h-1 bg-gray-100 dark:bg-gray-700"
          role="progressbar"
          aria-label="Recap progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
        >
          <div
            className="h-full bg-linear-to-r from-purple-500 to-blue-500"
            style={{ width: `${total ? (done / total) * 100 : 100}%` }}
          />
        </div>

        <div className="p-4" aria-live="polite">
          {current ? (
            <article
              className="rounded-md border border-gray-200 p-4 dark:border-gray-700"
              style={{
                borderLeftColor: getCategoryColor(current.category),
                borderLeftWidth: '4px',
              }}
            >
              <p className="mb-3 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <span className="truncate">{current.category}</span>
                <span className="shrink-0">· {sectionIds.length} left here</span>
                <span className="ml-auto shrink-0 font-mono">
                  {current.daily && '◆ '}
                  {current.recap && '★ '}L{current.level}
                </span>
              </p>
              <div className="mb-3 flex min-h-10 flex-wrap items-center gap-1.5">
                {showKeys ? (
                  current.solution.map(combo => (
                    <code key={combo} className="keycombo text-lg">
                      {combo}
                    </code>
                  ))
                ) : (
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'REVEAL' })}
                    className="rounded-md border border-dashed border-gray-300 px-3 py-1.5 text-sm text-gray-500 hover:border-gray-400 dark:border-gray-600 dark:text-gray-400"
                  >
                    Which keys? <Kbd>space</Kbd> to reveal
                  </button>
                )}
              </div>
              <p className="text-sm leading-relaxed text-gray-800 dark:text-gray-200">
                {parse(current.question)}
              </p>
            </article>
          ) : (
            <div className="py-6 text-center">
              <p className="mb-1 text-3xl" aria-hidden="true">
                🎉
              </p>
              <p className="font-medium text-gray-900 dark:text-white">
                {total === 0 ? 'Nothing left to recap here' : 'Recap done'}
              </p>
              <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">
                {knownCount} marked known this round
              </p>
              <div className="flex justify-center gap-2">
                {scope !== 'all' && (
                  <button
                    type="button"
                    onClick={() => restart('all')}
                    className={`${btn} bg-blue-600 text-white hover:bg-blue-700`}
                  >
                    Recap all commands
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className={`${btn} bg-gray-100 text-gray-800 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600`}
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>

        {current && (
          <div className="grid grid-cols-2 gap-2 px-4 pb-3">
            <button
              type="button"
              onClick={again}
              className={`${btn} bg-amber-100 text-amber-900 hover:bg-amber-200 dark:bg-amber-900/40 dark:text-amber-100 dark:hover:bg-amber-900/60`}
            >
              Again <Kbd>k</Kbd>
            </button>
            <button
              type="button"
              onClick={know}
              className={`${btn} bg-green-600 text-white hover:bg-green-700`}
            >
              Got it <Kbd>j</Kbd>
            </button>
            <button
              type="button"
              onClick={knowSection}
              className={`${btn} bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600`}
            >
              Know this section <Kbd>s</Kbd>
            </button>
            <button
              type="button"
              onClick={skipSection}
              className={`${btn} bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600`}
            >
              Skip section <Kbd>n</Kbd>
            </button>
          </div>
        )}

        <footer className="flex flex-wrap gap-x-3 gap-y-1 border-t border-gray-200 px-4 py-2 text-[11px] text-gray-500 dark:border-gray-700 dark:text-gray-400">
          <span>
            <Kbd>u</Kbd> undo
          </span>
          <span>
            <Kbd>h</Kbd> quiz
          </span>
          <span>
            <Kbd>a</Kbd> daily/core/all
          </span>
          <span>
            <Kbd>Esc</Kbd> close
          </span>
          <span className="ml-auto">Known cards are skipped</span>
        </footer>
      </section>
    </div>
  )
}
