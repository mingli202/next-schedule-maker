import type { RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { onWorkerMessage, postWorkerMessage } from "src/lib/store/worker";
import View from "@/components/View";
import type { SavedSection } from "@/types/schedule";

type Props = {
  index: number;
  /** the row the last schedule started on, shared so rows alternate */
  lastRef: RefObject<number>;
  paused: boolean;
};

/** px per second of the slowest schedule */
const MIN_SPEED = 216;
/** longest time step, e.g. after the tab was in the background */
const MAX_DT = 0.1;

export function MovingSchedule({ index, lastRef, paused }: Props) {
  const [schedule, setSchedule] = useState<Array<SavedSection>>([]);
  const ref = useRef<HTMLDivElement>(null);

  /**
   * Where the schedule is, kept here instead of read back from the DOM: a read
   * after the other schedules' writes forces a layout every frame
   * */
  const motion = useRef({
    /** px from the left, null before the first start */
    x: null as number | null,
    /** px per second */
    speed: 0,
    /** waiting for its next schedule, it does not move meanwhile */
    isWaiting: false,
    hasStarted: false,
  });

  useEffect(() => {
    return onWorkerMessage("mini-generate", (e) => {
      if (e.index !== index) {
        return;
      }
      if (e.schedule.length === 0) {
        postWorkerMessage({ type: "mini-generate", index });
        return;
      }
      setSchedule(e.schedule);
      motion.current.isWaiting = false;
    });
  }, [index]);

  useEffect(() => {
    const el = ref.current;
    if (paused || !el) {
      return;
    }

    const m = motion.current;
    let frameId = 0;
    let last: number | null = null;

    /** sends it back to the left with a new schedule */
    const restart = () => {
      let row = lastRef.current;
      while (row === lastRef.current) {
        row = Math.floor(Math.random() * 3);
      }
      lastRef.current = row;

      m.x = -(1200 + Math.random() * 600);
      m.speed = MIN_SPEED * (0.5 * Math.random() + 1);
      m.isWaiting = true;

      el.style.top = `${[-20, 10, 40][row] + Math.random() * 10}%`;
      el.style.zIndex = `${Math.floor(Math.random() * 1000)}`;
      el.style.transform = `translate3d(${m.x}px, 0, 0)`;
      postWorkerMessage({ type: "mini-generate", index });
    };

    const frame = (t: DOMHighResTimeStamp) => {
      frameId = requestAnimationFrame(frame);
      const dt = last === null ? 0 : Math.min((t - last) / 1000, MAX_DT);
      last = t;

      if (m.x === null) {
        // it waits offscreen at 110vw and starts once that is past the right
        // edge + 50px, so screens 500px wide or narrower keep it still
        if (window.innerWidth * 1.1 > window.innerWidth + 50) {
          restart();
        }
        return;
      }

      if (m.x > window.innerWidth + 50) {
        restart();
        return;
      }

      if (m.isWaiting) {
        return;
      }

      m.x += m.speed * dt;
      el.style.transform = `translate3d(${m.x}px, 0, 0)`;
    };

    // the schedules start one after the other, only the first time
    const timeoutId = window.setTimeout(
      () => {
        m.hasStarted = true;
        frameId = requestAnimationFrame(frame);
      },
      m.hasStarted ? 0 : 1000 * index,
    );

    return () => {
      clearTimeout(timeoutId);
      cancelAnimationFrame(frameId);
    };
  }, [index, lastRef, paused]);

  return (
    <div
      className="absolute top-0 left-0 h-160 w-[64.7rem] overflow-hidden shadow-[rgba(0,0,0,0.56)_0px_22px_70px_4px] will-change-transform"
      // offscreen until it starts, then moved by the animation
      style={{ transform: "translate3d(110vw, 0, 0)" }}
      ref={ref}
    >
      <View savedSections={schedule} disableControls />
    </div>
  );
}
