import type { Variants } from "framer-motion";
import { motion } from "framer-motion";

function PageLoading() {
  const children: Variants = {
    initial: {
      rotateY: 0,
      z: 0,
      backgroundColor: "#062c43",
    },
    animate: {
      rotateY: 180,
      z: [0, -5, 0],
      backgroundColor: ["#062c43", "#9ccddc", "#062c43"],
    },
  };

  return (
    // fills its container, not the screen: it is shown inside the side pane,
    // centered on the screen it was off the pane and clipped
    <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-4">
      <motion.div
        className="grid grid-cols-3 grid-rows-3 gap-2"
        style={{ perspective: 100 }}
      >
        {[...Array(9).keys()].map((i) => (
          <motion.div
            key={i}
            className="bg-bg-secondary h-8 w-8 rounded-sm"
            variants={children}
            initial="initial"
            animate="animate"
            transition={{
              repeat: Infinity,
              repeatType: "loop",
              duration: 0.7,
              delay: i * 0.05,
              repeatDelay: 8 * 0.05 + 1,
            }}
          />
        ))}
      </motion.div>

      <p>Loading...</p>
    </div>
  );
}

export default PageLoading;
