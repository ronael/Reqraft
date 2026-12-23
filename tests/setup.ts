// `waitFor` and `findBy…` give up after one second by default: a busy computer
// can take longer to draw a window.
if (typeof document !== "undefined") {
  const { configure } = await import("@testing-library/dom");
  configure({ asyncUtilTimeout: 10_000 });
}

export {};
