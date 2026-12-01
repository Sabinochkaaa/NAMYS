# ADR-0013. NAMYS RELIEF — rebuilt toy physics sandbox

**Status:** proposed implementation on feature branch; supersedes the first visual prototype only after review.

- The isolated `/relief` route remains a lazy-loaded frontend-only game module.
- The game uses the already-installed Three.js renderer and cannon-es rigid-body world; no new runtime dependency is introduced.
- The toy ragdoll is a linked set of independently simulated rigid bodies. It is a constrained rigid-body approximation, not a volumetric soft-body solver.
- Seams, cotton particles, rope constraints, toy props, confetti and local face texture are game-only state.
- User photos are read as local browser files and converted to a canvas texture; no photo upload endpoint is called.
- The game does not access report, evidence, staff, or analytics APIs.
- AI generation is represented by a clearly local preset/demo flow; no external AI request is made.
- The scene is disposable on route exit and supports reduced-motion and low-quality rendering.
- Visual paint is a decorative toy-material mark only; no anatomical injury simulation.
