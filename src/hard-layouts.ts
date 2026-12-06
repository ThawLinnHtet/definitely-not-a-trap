import type { ObjectData } from './levels';

type HardLayout = {
  checkpoints: readonly number[];
  baitCoins: readonly number[];
  traps: readonly ObjectData[];
};

export const hardLayouts: readonly HardLayout[] = [
  {
    checkpoints: [1765, 4328, 5820],
    baitCoins: [968, 1617, 3445, 4588, 5867, 7330],
    traps: [['jumpSpikes', 4130, 306, 0, 95], ['releaseSpikes', 5340, 306, 53, 100]],
  },
];
