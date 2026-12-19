import { compute, type Frame } from '../src/miniMath.ts';
self.onmessage = ({ data }: MessageEvent<Frame>) => self.postMessage(compute(data));
