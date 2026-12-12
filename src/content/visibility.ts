/** On-screen tracking for cards, on top of IntersectionObserver. */
import type { Visibility, VisibilityFactory } from "./controller.ts";

/** How far beyond the viewport a card counts as on screen, so its title is ready in time. */
export const ROOT_MARGIN = "200px 0px";

export function intersectionVisibility(Observer: typeof IntersectionObserver): VisibilityFactory {
  return (onChange): Visibility => {
    const observer = new Observer(
      (entries) => {
        for (const entry of entries) onChange(entry.target, entry.isIntersecting);
      },
      { rootMargin: ROOT_MARGIN },
    );
    return {
      observe: (el) => observer.observe(el),
      unobserve: (el) => observer.unobserve(el),
      disconnect: () => observer.disconnect(),
    };
  };
}
