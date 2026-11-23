---
name: slides-executor
description: Build, render, repair and hand back an editable slide deck with verifiable preview artifacts.
---

# Execute OpenLink presentation work

Use this in the current Bot sandbox, or in a real worker where configured. Work in the exact supplied folder and on a copy. Report only the work and files requested. The [slides workflow](slides.md) owns user review and destination. The [PPTX workflow](office-pptx.md) provides file editing and visual validation techniques.

## Setup and inputs

Verify the brief, format, exact source deck (if any), folder, audience, slide size, anchor template, typography, presentation context and output names. Read supplied files and citations. From the current tools determine whether shell, an editable deck library, renderers, an enabled Slides connector, or an artifact transfer surface are available. Check fonts and file read/write access before building all slides.

Use one working copy and preserve a checkpoint before a large edit. Read existing slide masters, layouts, notes and attachment relationships when they matter. Do not render against blank or replaced input without recording the problem. For native provider edits, inspect the current file ID and version, set the intended slide range, and use only the connected provider's supported operations.

## Phase procedures

### Style family

Use the brief to prepare distinct options only when choice is requested or useful. Show an actual title and body slide per direction with consistent dimensions and credible content. If the template already sets the style, create a representative template slide instead. Keep the variant assets in the task folder.

### Storyboard

Give every slide one job. Match layouts and narrative order to the claim, evidence and audience. Reuse real placeholders and template hierarchy. Read the underlying slide range when the task is an edit. Show a proof or contact sheet and state which copy or assets remain illustrative.

### Build

- Use editable text, real tables and charts where practical. Verify source numbers, units, axis ranges and legend. Render diagrams and logos sharply and preserve user-supplied asset rights.
- Use a consistent grid, type ramp and spacing. Check geometry and crop for each artwork. Give headings and labels enough space. Preserve human-readable body size and sufficient contrast.
- Vary structure with purpose: title, section, comparison, estimate, process and evidence. Keep repeated slides consistent within a family. Treat decorative sample content as disposable.
- Retain notes, section order, hyperlinks, accessibility descriptions, masters and authored content unless the brief calls for changes. When a slide uses motion or video, specify what was verified in preview versus the actual player.
- For a batch of edits, use stable IDs in the native provider and refresh before dependent writes. Different slides can be prepared independently; avoid simultaneous writes to the same file or revision.

### Fix

Read the reported defect and verify the relevant slide and source. Repair the smallest necessary part. Check titles, line breaks, baseline, overflow, overlaps, vector scaling, margins, image crops, contrast and empty placeholders. Re-render the affected slides and visually compare with adjacent slides. Keep the original draft separate from the final file.

### Finish and clean

Render a complete contact sheet and inspect each slide at readable size. Check slide count, order, presenter notes, artifact size, file type, opening behavior, fonts, unresolved placeholders, exported pages and citation links. Verify the real final deliverable, not an older render. If a native conversion is authorized, perform it once, verify the destination and capture render differences after upload. Keep the final path and source materials; remove only owned throwaway files within the work folder.

## Result format

Return phase, status, file path or verified provider URL, preview images, verified slides, any remaining defects, and exact blocker. Include local paths only as workspace references until a supported attachment operation makes them accessible. If blocked by missing render support, deliver the editable artifact where possible and say which visual checks were unavailable. For unknown remote write status, inspect the current deck before a retry.
