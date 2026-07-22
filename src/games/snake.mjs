// Built-in "game" activity: snake. Implements the game interface the host
// runs: create() -> { onKey(namedKey), tick(), render() -> lines }.
// The host ticks visible games fast (~9/s) and routes them the same named
// keys protocol activities get ("up", "down", "left", "right", "space", …).

const COLS = 24;
const ROWS = 10;

export function create() {
  let snake, dir, nextDir, food, score, best = 0, dead, moveEvery, sinceMove;

  function reset() {
    snake = [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }];
    dir = { x: 1, y: 0 };
    nextDir = dir;
    score = 0;
    dead = false;
    moveEvery = 2; // game advances every 2 fast-ticks (~220ms per cell)
    sinceMove = 0;
    placeFood();
  }

  function placeFood() {
    do {
      food = { x: rand(COLS), y: rand(ROWS) };
    } while (snake.some((s) => s.x === food.x && s.y === food.y));
  }

  function rand(n) {
    return Math.floor(Math.random() * n);
  }

  function onKey(key) {
    if (dead && (key === "space" || key === "enter")) { reset(); return; }
    const wanted =
      key === "up" ? { x: 0, y: -1 } :
      key === "down" ? { x: 0, y: 1 } :
      key === "right" ? { x: 1, y: 0 } :
      key === "left" ? { x: -1, y: 0 } : null;
    // No instant 180° turns.
    if (wanted && (wanted.x !== -dir.x || wanted.y !== -dir.y)) nextDir = wanted;
  }

  function tick() {
    if (dead) return;
    sinceMove += 1;
    if (sinceMove < moveEvery) return;
    sinceMove = 0;
    dir = nextDir;
    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
    const hitWall = head.x < 0 || head.x >= COLS || head.y < 0 || head.y >= ROWS;
    const hitSelf = snake.some((s) => s.x === head.x && s.y === head.y);
    if (hitWall || hitSelf) {
      dead = true;
      best = Math.max(best, score);
      return;
    }
    snake.unshift(head);
    if (head.x === food.x && head.y === food.y) {
      score += 1;
      placeFood();
    } else {
      snake.pop();
    }
  }

  function render() {
    // Terminal cells are ~2:1 (tall), so each game cell is TWO characters
    // wide. Solid blocks + color segments (no shade characters: their dot
    // pattern moirés badly in browsers).
    const CELL = {
      head: ["██", "yellow"],
      body: ["██", "green"],
      food: ["● ", "red"],
      empty: ["  ", null],
    };
    const grid = Array.from({ length: ROWS }, () => Array(COLS).fill("empty"));
    grid[food.y][food.x] = "food";
    snake.forEach((s, i) => { grid[s.y][s.x] = i === 0 ? "head" : "body"; });

    const seg = (t, style) => (style ? { t, style } : t);
    const border = "─".repeat(COLS * 2);
    const lines = [
      seg(`  score ${score} · best ${best}`, "dim"),
      seg(`  ┌${border}┐`, "gray"),
    ];
    for (const row of grid) {
      const segs = [seg("  │", "gray")];
      let run = "";
      let runStyle = null;
      const flush = () => { if (run) segs.push(seg(run, runStyle)); run = ""; };
      for (const cell of row) {
        const [txt, style] = CELL[cell];
        if (style !== runStyle) { flush(); runStyle = style; }
        run += txt;
      }
      flush();
      segs.push(seg("│", "gray"));
      lines.push(segs);
    }
    lines.push(seg(`  └${border}┘`, "gray"));
    lines.push(seg(dead ? "  ✝ game over — [space] restart" : "  arrows to steer", "dim"));
    return lines;
  }

  reset();
  return { onKey, tick, render };
}
