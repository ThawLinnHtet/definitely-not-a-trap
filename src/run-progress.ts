import { isCollectible, levels } from './levels';

const RUN_KEY = 'definitely-not-a-trap-checkpoint';
const RECORDS_KEY = 'definitely-not-a-trap-records';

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

export function readRun(): SavedRun | undefined {
  const saved=read<SavedRun>(RUN_KEY);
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

export function writeRun(run: SavedRun, replace=false) {
  if (replace || readRun()?.id===run.id) write(RUN_KEY,run);
}

export function finishRun(id: string | undefined) {
  if (id===undefined || readRun()?.id!==id) return;
  try { localStorage.removeItem(RUN_KEY); }
  catch { /* Storage may be unavailable. */ }
}

export function readRecords() {
  const stored=read<Array<LevelRecord | null>>(RECORDS_KEY);
  return levels.map((_,index)=>{
    const best=Array.isArray(stored)?stored[index]:undefined;
    return best && nonnegativeInteger(best.timeMs) && nonnegativeInteger(best.deaths) ? best : null;
  });
}

export function recordClear(index: number, timeMs: number, deaths: number) {
  const records=readRecords();
  const previous=records[index];
  const best={
    timeMs:Math.min(timeMs,previous?.timeMs ?? timeMs),
    deaths:Math.min(deaths,previous?.deaths ?? deaths),
  };
  records[index]=best;
  write(RECORDS_KEY,records);
  return best;
}

export function formatTime(timeMs: number) {
  const seconds=Math.floor(timeMs/1000);
  const tenths=Math.floor(timeMs%1000/100);
  return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+'.'+tenths;
}
