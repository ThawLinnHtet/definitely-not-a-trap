import { isCollectible, levelsFor, type Difficulty } from './levels';

const RUN_KEY = 'definitely-not-a-trap-checkpoint';
const RECORDS_KEY = 'definitely-not-a-trap-records';

const modeKey = (key: string, difficulty: Difficulty) => difficulty === 'hard' ? key + '-hard-v2' : key;

export type SavedRun = {
  id: string;
  index: number;
  checkpoint?: number;
  lives: number;
  coins: number[];
  bossHits: number;
  timeMs: number;
  deaths: number;
};

type LevelRecord = { timeMs: number; deaths: number };

function read<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined; }
  catch { return undefined; }
}

function write(key: string, value: unknown) {
  try { localStorage.setItem(key,JSON.stringify(value)); }
  catch { /* Progress stays in the current session when storage is unavailable. */ }
}

function nonnegativeInteger(value: unknown): value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0;
}

export function readRun(difficulty: Difficulty = 'easy'): SavedRun | undefined {
  const levels=levelsFor(difficulty);
  const saved=read<SavedRun>(modeKey(RUN_KEY,difficulty));
  if (!saved || typeof saved.id!=='string' || !nonnegativeInteger(saved.index) || !levels[saved.index]) return;
  const level=levels[saved.index];
  if (saved.checkpoint!==undefined && !level.checkpoints.includes(saved.checkpoint)) return;
  if (!Number.isSafeInteger(saved.lives) || !nonnegativeInteger(saved.timeMs) ||
      !nonnegativeInteger(saved.deaths) || !nonnegativeInteger(saved.bossHits) || saved.bossHits>3) return;
  if (saved.bossHits && !level.objects.some(([type])=>type==='boss')) return;
  if (!Array.isArray(saved.coins) ||
      !saved.coins.every(id=>nonnegativeInteger(id) && isCollectible(level.objects[id]?.[0]))) return;
  return saved;
}

export function writeRun(run: SavedRun, replace=false, difficulty: Difficulty = 'easy') {
  if (replace || readRun(difficulty)?.id===run.id) write(modeKey(RUN_KEY,difficulty),run);
}

export function finishRun(id: string | undefined, difficulty: Difficulty = 'easy') {
  if (id===undefined || readRun(difficulty)?.id!==id) return;
  try { localStorage.removeItem(modeKey(RUN_KEY,difficulty)); }
  catch { /* Storage may be unavailable. */ }
}

export function readRecords(difficulty: Difficulty = 'easy') {
  const stored=read<Array<LevelRecord | null>>(modeKey(RECORDS_KEY,difficulty));
  return levelsFor(difficulty).map((_,index)=>{
    const best=Array.isArray(stored)?stored[index]:undefined;
    return best && nonnegativeInteger(best.timeMs) && nonnegativeInteger(best.deaths) ? best : null;
  });
}

export function recordClear(index: number, timeMs: number, deaths: number, difficulty: Difficulty = 'easy') {
  const records=readRecords(difficulty);
  const previous=records[index];
  const best={
    timeMs:Math.min(timeMs,previous?.timeMs ?? timeMs),
    deaths:Math.min(deaths,previous?.deaths ?? deaths),
  };
  records[index]=best;
  write(modeKey(RECORDS_KEY,difficulty),records);
  return best;
}

export function formatTime(timeMs: number) {
  const seconds=Math.floor(timeMs/1000);
  const tenths=Math.floor(timeMs%1000/100);
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+'.'+tenths;
}
