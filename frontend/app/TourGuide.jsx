"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

const TOUR_STEPS = [
  {
    target: "[data-tour='sidebar-steps']",
    title: "Reports and folders",
    description: "Use the dashboard sidebar to filter recent reports, drafts, all reports, starred reports, and project folders.",
    placement: "right",
  },
  {
    target: "[data-tour='dashboard-actions']",
    title: "Find or create a report",
    description: "Search your reports or start a new report from the dashboard.",
    placement: "right",
  },
  {
    target: "[data-tour='saved-reports']",
    title: "Saved reports",
    description: "Open an existing report from this list. Use the dashboard filters to narrow the results.",
    placement: "top",
  },
  {
    target: "[data-tour='dashboard-filters']",
    title: "Filter and organize",
    description: "Choose a report tab, filter by status, sort the list, or switch between grid and list views.",
    placement: "bottom",
  },
  {
    target: "[data-tour='project-details']",
    title: "Project details",
    description: "Enter the project and trailer information used throughout the report.",
    placement: "right",
  },
  {
    target: "[data-tour='project-libraries']",
    title: "Materials and compliance",
    description: "Choose material properties and add the standards and clauses that define the report analyses.",
    placement: "top",
  },
  {
    target: "[data-tour='progress']",
    title: "Section completeness",
    description: "See how many project and section fields are filled for the current PDF section.",
    placement: "bottom",
  },
  {
    target: "[data-tour='page-thumbnails']",
    title: "Page thumbnails",
    description: "Use the larger previews to jump directly to a page in the current report section.",
    placement: "bottom",
  },
  {
    target: "[data-tour='report-canvas']",
    title: "Report page",
    description: "Review the current PDF page here. Select grey linked values to edit report inputs, or use the toolbar or right-click menu for other edits.",
    placement: "left",
  },
  {
    target: "[data-tour='report-canvas']",
    title: "Right-click menu",
    description: "Right-click anywhere on the report page to open a quick menu at that spot:",
    items: [
      ["Edit text", "change the wording of the paragraph you clicked"],
      ["Add image / Add table", "place a new figure or table at the clicked position"],
      ["Undo / Redo", "step back or forward through your changes"],
      ["Go to section", "jump to any report section"],
      ["Download PDF / Word", "export the report without leaving the page"],
      ["View", "switch between fit width, fit page, 100% and two pages"],
    ],
    placement: "left",
  },
  {
    target: "[data-tour='editor-tools']",
    title: "PDF editing tools",
    description: "Select linked values, edit text, add images or tables, and adjust the page view from this toolbar. The same tools are available by right-clicking the page.",
    placement: "right",
  },
  {
    target: "[data-tour='linked-edits']",
    title: "Edit linked report values",
    description: "Click a grey value in the PDF to add or edit it. Saved values update calculations and refresh the preview automatically.",
    placement: "left",
  },
  {
    target: "[data-tour='section-navigation']",
    title: "Move between sections",
    description: "Use the arrows to go to the previous or next report section.",
    placement: "bottom",
  },
  {
    target: "[data-tour='preview-export']",
    title: "Preview and export",
    description: "Review the report, check its warnings, and download the final PDF or Word document.",
    placement: "left",
  },
  {
    target: "[data-tour='page-header']",
    title: "Current page",
    description: "This heading identifies the current workflow page.",
    placement: "bottom",
  },
  {
    target: "[data-tour='stage-nav']",
    title: "Workflow navigation",
    description: "Use Back and Next to move through the project, libraries, and report workflow.",
    placement: "top",
  },
  {
    target: "[data-tour='help-tabs']",
    title: "Top navigation",
    description: "Return to the dashboard or reopen this guided tour from the top bar.",
    placement: "bottom",
  },
  {
    target: "[data-tour='profile']",
    title: "Your profile",
    description: "Open your profile to review or update your account details and initials.",
    placement: "bottom",
  },
];

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

function findVisibleTarget(selector) {
  return Array.from(document.querySelectorAll(selector)).find((element) => {
    const bounds = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && bounds.width > 0 && bounds.height > 0;
  }) || null;
}

export default function TourGuide({ open, onClose }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [steps, setSteps] = useState(TOUR_STEPS);
  const [rect, setRect] = useState(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const cardRef = useRef(null);
  const [cardH, setCardH] = useState(270);
  const reduceMotion = useReducedMotion();
  const step = steps[stepIndex] || TOUR_STEPS[0];

  useEffect(() => {
    if (!open) return undefined;
    setStepIndex(0);
    setRect(null);
    const frame = window.requestAnimationFrame(() => {
      const available = TOUR_STEPS.filter((item) => findVisibleTarget(item.target));
      setSteps(available.length ? available : [TOUR_STEPS[TOUR_STEPS.length - 1]]);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const measure = useCallback(() => {
    if (!open || typeof window === "undefined") return;
    const element = findVisibleTarget(step.target);
    setViewport({ width: window.innerWidth, height: window.innerHeight });

    if (!element) {
      setRect(null);
      return;
    }

    element.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "nearest",
      inline: "nearest",
    });

    // Measure after scrolling so the spotlight follows the final position.
    window.requestAnimationFrame(() => {
      const bounds = element.getBoundingClientRect();
      setRect({ top: bounds.top, left: bounds.left, width: bounds.width, height: bounds.height });
    });
  }, [open, step.target, reduceMotion]);

  useEffect(() => {
    if (!open) return;
    measure();
    const frame = window.requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, measure, stepIndex]);

  // Measure the real card height (it changes per step, e.g. the right-click list) so it can be placed where it fits.
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!open || !el) return undefined;
    const update = () => setCardH(el.offsetHeight);
    update();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, stepIndex, steps]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "");
      if (event.key === "Escape") onClose?.();
      if (!typing && event.key === "ArrowRight") setStepIndex((current) => Math.min(current + 1, steps.length - 1));
      if (!typing && event.key === "ArrowLeft") setStepIndex((current) => Math.max(current - 1, 0));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, steps.length]);

  const next = () => {
    if (stepIndex === steps.length - 1) onClose?.();
    else setStepIndex((current) => current + 1);
  };

  const isMobile = viewport.width > 0 && viewport.width < 640;
  const margin = 16;
  const gap = 16;
  const cardWidth = Math.min(380, Math.max(280, viewport.width - 32));
  const maxCardH = Math.max(200, viewport.height - margin * 2);
  const h = Math.min(cardH, maxCardH);

  let cardStyle = {
    width: cardWidth,
    left: viewport.width ? (viewport.width - cardWidth) / 2 : 16,
    top: viewport.height ? Math.max(margin, (viewport.height - h) / 2) : 80,
    maxHeight: maxCardH,
  };

  if (isMobile) {
    // Bottom sheet: capped so the spotlighted element stays partly visible above it.
    cardStyle = { left: 12, right: 12, bottom: 12, width: "auto", top: "auto", maxHeight: "55dvh" };
  } else if (rect && viewport.width) {
    const right = rect.left + rect.width;
    const bottom = rect.top + rect.height;
    const fits = {
      right: viewport.width - right >= cardWidth + gap + margin,
      left: rect.left >= cardWidth + gap + margin,
      bottom: viewport.height - bottom >= h + gap + margin,
      top: rect.top >= h + gap + margin,
    };
    const side = [step.placement, "right", "left", "bottom", "top"].find((s) => fits[s]);

    let left;
    let top;
    if (side === "right") {
      left = right + gap;
      top = rect.top + rect.height / 2 - h / 2;
    } else if (side === "left") {
      left = rect.left - cardWidth - gap;
      top = rect.top + rect.height / 2 - h / 2;
    } else if (side === "bottom") {
      left = rect.left + rect.width / 2 - cardWidth / 2;
      top = bottom + gap;
    } else if (side === "top") {
      left = rect.left + rect.width / 2 - cardWidth / 2;
      top = rect.top - h - gap;
    } else {
      // Target is too large for any side (e.g. the report page on a small window):
      // dock the card in the bottom-right corner of the viewport.
      left = viewport.width - cardWidth - margin;
      top = viewport.height - h - margin;
    }

    cardStyle = {
      width: cardWidth,
      left: clamp(left, margin, Math.max(margin, viewport.width - cardWidth - margin)),
      top: clamp(top, margin, Math.max(margin, viewport.height - h - margin)),
      maxHeight: maxCardH,
    };
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[100]"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.18 }}
          aria-modal="true"
          role="dialog"
          aria-label="ReportGenix guided tour"
        >
          <div className="absolute inset-0 bg-[#031323]/75" />

          {rect && (
            <motion.div
              className="pointer-events-none fixed z-[101] rounded-xl border-2 border-[#f84f63]"
              animate={{
                top: rect.top - 5,
                left: rect.left - 5,
                width: rect.width + 10,
                height: rect.height + 10,
              }}
              transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 28 }}
              style={{ boxShadow: "0 0 0 9999px rgba(3, 19, 35, 0.72), 0 0 28px rgba(248, 79, 99, 0.35)" }}
            />
          )}

          <motion.section
            key={stepIndex}
            ref={cardRef}
            className="fixed z-[102] overflow-y-auto overscroll-contain rounded-2xl border border-[#2f5b75] bg-[#0e3250] p-4 text-[#f3f8f7] shadow-2xl sm:p-6"
            style={cardStyle}
            initial={reduceMotion ? false : { opacity: 0, y: 14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: reduceMotion ? 0 : 0.22 }}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-[11px] font-semibold uppercase tracking-[.16em] text-[#f84f63] sm:text-xs">ReportGenix tour</span>
              <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-xl leading-none text-[#a9c1ca] hover:bg-white/10 hover:text-white" aria-label="Close tour">&times;</button>
            </div>

            <div className="mb-4 flex items-center gap-1.5" aria-label={`Step ${stepIndex + 1} of ${steps.length}`}>
              {steps.map((item, index) => (
                <span key={item.title} className={`h-1.5 flex-1 rounded-full ${index <= stepIndex ? "bg-[#f84f63]" : "bg-[#31556c]"}`} />
              ))}
            </div>

            <h2 className="text-lg font-semibold text-white sm:text-xl">{step.title}</h2>
            <p className="mt-2 text-sm leading-6 text-[#c1d6dc]">{step.description}</p>

            {step.items?.length ? (
              <ul className="mt-3 space-y-1.5 text-xs leading-5 text-[#c1d6dc]">
                {step.items.map(([name, text]) => (
                  <li key={name} className="flex gap-2">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#f84f63]" aria-hidden="true" />
                    <span><b className="font-semibold text-white">{name}</b> &ndash; {text}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {!rect && (
              <p className="mt-3 text-xs leading-5 text-[#8fbcc0]">This item is not visible on the current page, but you can continue the tour.</p>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 sm:mt-6">
              <span className="text-xs text-[#c8dfe1]">{stepIndex + 1} of {steps.length}</span>
              <div className="flex w-full gap-2 sm:w-auto">
                <button type="button" onClick={onClose} className="min-h-10 flex-1 rounded-md px-2 py-2 text-xs font-medium text-[#c8dfe1] transition hover:bg-white/5 hover:text-white sm:flex-none" aria-label="Skip tour">Skip</button>
                <button type="button" onClick={() => setStepIndex((current) => Math.max(0, current - 1))} disabled={stepIndex === 0} className="min-h-10 flex-1 rounded-md border border-[#2f5b75] px-3 py-2 text-sm font-medium text-[#c8dfe1] transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-35 sm:flex-none">Back</button>
                <button type="button" onClick={next} className="min-h-10 flex-1 rounded-md bg-[#f84f63] px-4 py-2 text-sm font-semibold text-[#0a1f36] transition hover:bg-[#ff667a] sm:flex-none">{stepIndex === steps.length - 1 ? "Finish" : "Next"}</button>
              </div>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}