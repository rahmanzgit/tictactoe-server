const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");
const os = require("os");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  transports: ["websocket", "polling"],
});

// Health check endpoint
app.get("/", (req, res) => res.send("Tic Tac Toe server is running"));

const rooms = new Map();

function generateRoomCode() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function checkWinner(squares) {
  const lines = [
    [0,1,2],[3,4,5],[6,7,8],
    [0,3,6],[1,4,7],[2,5,8],
    [0,4,8],[2,4,6],
  ];
  for (const [a,b,c] of lines) {
    if (squares[a] && squares[a] === squares[b] && squares[a] === squares[c]) {
      return { winner: squares[a], line: [a,b,c] };
    }
  }
  return null;
}

io.on("connection", (socket) => {
  console.log(`[+] Connected: ${socket.id}`);

  socket.on("create_room", () => {
    let code;
    do { code = generateRoomCode(); } while (rooms.has(code));

    const room = {
      code,
      players: [{ id: socket.id, mark: "X" }],
      squares: Array(9).fill(null),
      isXTurn: true,
      scores: { X: 0, O: 0, draws: 0 },
      startingMark: "X",
    };
    rooms.set(code, room);
    socket.join(code);
    socket.emit("room_created", { code, mark: "X" });
    console.log(`[Room] Created: ${code}`);
  });

  socket.on("join_room", ({ code }) => {
    const room = rooms.get(code?.toUpperCase());
    if (!room) {
      socket.emit("error", { message: "Room not found. Check the code and try again." });
      return;
    }
    if (room.players.length >= 2) {
      socket.emit("error", { message: "Room is full. Try creating a new game." });
      return;
    }
    room.players.push({ id: socket.id, mark: "O" });
    socket.join(code);
    socket.emit("room_joined", { code, mark: "O" });
    io.to(code).emit("game_start", {
      squares: room.squares,
      isXTurn: room.isXTurn,
      scores: room.scores,
    });
    console.log(`[Room] ${code} is now full — game starting`);
  });

  socket.on("make_move", ({ code, index }) => {
    const room = rooms.get(code);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (!player) return;
    const expectedMark = room.isXTurn ? "X" : "O";
    if (player.mark !== expectedMark) return;
    if (room.squares[index]) return;

    room.squares[index] = player.mark;
    const result = checkWinner(room.squares);
    const isDraw = !result && room.squares.every(Boolean);

    if (result) room.scores[result.winner]++;
    else if (isDraw) room.scores.draws++;
    else room.isXTurn = !room.isXTurn;

    io.to(code).emit("game_update", {
      squares: room.squares,
      isXTurn: room.isXTurn,
      scores: room.scores,
      result: result || (isDraw ? { winner: null, line: [], isDraw: true } : null),
    });
  });

  socket.on("rematch", ({ code }) => {
    const room = rooms.get(code);
    if (!room) return;
    if (!room.rematchVotes) room.rematchVotes = new Set();
    room.rematchVotes.add(socket.id);
    if (room.rematchVotes.size === 2) {
      room.startingMark = room.startingMark === "X" ? "O" : "X";
      room.isXTurn = room.startingMark === "X";
      room.squares = Array(9).fill(null);
      room.rematchVotes = new Set();
      io.to(code).emit("game_start", {
        squares: room.squares,
        isXTurn: room.isXTurn,
        scores: room.scores,
      });
    } else {
      socket.to(code).emit("rematch_requested");
    }
  });

  socket.on("disconnect", () => {
    console.log(`[-] Disconnected: ${socket.id}`);
    for (const [code, room] of rooms.entries()) {
      const idx = room.players.findIndex(p => p.id === socket.id);
      if (idx !== -1) {
        io.to(code).emit("player_left");
        rooms.delete(code);
        break;
      }
    }
  });
});

const PORT = process.env.PORT || 3001;

// Listen on 0.0.0.0 so mobile devices on the same network can connect
server.listen(PORT, "0.0.0.0", () => {
  console.log(`\nTic Tac Toe server running!`);
  console.log(`  Local:   http://localhost:${PORT}`);
  
  // Print all local IPs so user knows what address to use
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === "IPv4" && !net.internal) {
        console.log(`  Network: http://${net.address}:${PORT}`);
      }
    }
  }
  console.log();
});
