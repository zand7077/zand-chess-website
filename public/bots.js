/* Bot and coach characters shared by the lobby and the game page. */
(function () {
  const personas = {
    200: {
      key: "ben", name: "Ben", role: "bot", level: "Beginner", style: "Just learning",
      bio: "Ben learned the moves last week and is having a great time. He sometimes forgets his pieces can be captured.",
      greeting: ["Hi! I'm Ben. I just learned how the horse moves! Let's play!", "Oh wow, a real game! Go easy on me, okay?"],
      thinking: ["Hmm… which one was the bishop again?", "Ooh, let me think…", "Eeny, meeny, miny…"],
      move: ["There! I moved a thing!", "I think that's a good one!", "Your turn!"],
      capture: ["Yay, I got one!", "Ooh, I took a piece! Is that allowed? It's allowed!"],
      check: ["Check! I think? Yeah, check!", "Your king is in trouble! Maybe!"],
      userGood: ["Whoa, nice move!", "How did you think of that?"],
      userBlunder: ["Wait… is that piece free?", "Ooh, I think you left something behind!"],
      userCapture: ["Hey! I needed that!", "Aww, not my favourite piece!"],
      win: ["I won?! Wait till I tell everyone!"],
      loss: ["Good game! You're really good. I'll practise more!"],
      draw: ["A draw! That's like both of us winning, right?"],
    },
    400: {
      key: "rowan", name: "Coach Rowan", role: "coach", level: "Fundamentals", style: "Patient teacher",
      bio: "Rowan coaches new players at a local club. Expect friendly reminders about safety, development and the centre.",
      greeting: ["Hi, I'm Rowan! I'll play gently and point things out as we go. Start by grabbing the centre.", "Welcome! Let's focus on the basics today: develop pieces, castle, and check what's hanging."],
      thinking: ["Let me see what you're threatening first — that's always step one.", "Before I move, I ask: what changed after my opponent's move?"],
      move: ["Your turn. Check every capture and every check before you decide.", "Over to you. Which of your pieces isn't doing anything yet?", "Your move — is your king safe?"],
      capture: ["I took a piece. Could you have protected it? Look back at what it was defending.", "That piece was undefended. Make a habit of counting attackers and defenders."],
      check: ["Check! Find all three ways out: move the king, block, or capture.", "That's check. Which answer keeps your position healthiest?"],
      tips: [
        "Knights before bishops is a good rule of thumb in the opening.",
        "Try not to move the same piece twice in the opening.",
        "Castling early keeps your king out of trouble.",
        "A piece in the centre controls more squares than one on the edge.",
      ],
      win: ["Good game! Let's review it — the move list shows where things turned."],
      loss: ["Well played! You used your pieces together really nicely."],
      draw: ["A draw — solid! Next time look for ways to keep making progress."],
    },
    1000: {
      key: "mia", name: "Mia", role: "bot", level: "Intermediate", style: "Solid and steady",
      bio: "Mia plays in weekend tournaments. She likes sound positions and won't give away pieces for free.",
      greeting: ["Hey, I'm Mia. Good luck — I don't give up easily.", "Ready when you are. Let's have a good one."],
      thinking: ["Hmm, that's interesting…", "Give me a second here.", "Okay, what are you up to?"],
      move: ["Your move.", "Let's see how you handle that.", "That should hold."],
      capture: ["I'll take that, thanks.", "Material is material."],
      check: ["Check.", "Mind your king."],
      userGood: ["Nice one. Didn't see that coming.", "Good move — that's annoying."],
      userBlunder: ["Are you sure about that?", "I think you just dropped something."],
      userCapture: ["Fair trade… I hope.", "Ah, I missed that."],
      win: ["Good game! That was close for a while."],
      loss: ["Well played. You earned that one."],
      draw: ["A draw — fair result, I think."],
    },
    1200: {
      key: "ava", name: "Coach Ava", role: "coach", level: "Strategy", style: "Plans and structure",
      bio: "Ava teaches how to make plans: pawn structure, good and bad pieces, and when to trade. She explains the why behind each move.",
      greeting: ["Hello, I'm Ava. Today, try to have a plan behind every move — I'll tell you when I spot one.", "Welcome. Strong players ask: what's my worst piece, and how do I improve it? Let's play."],
      thinking: ["Let's look at the pawn structure — it tells us where to play.", "Which side of the board should we be playing on? Let me think."],
      move: ["Your move. Which of your pieces would you most like to improve?", "Over to you. Think about where your rooks belong.", "Your turn — is there a weakness in my camp you can aim at?"],
      capture: ["I took material. Trades favour the side with the better structure — keep that in mind.", "That capture changes the pawn structure. What does that open up?"],
      check: ["Check. Answer calmly — the best defence often improves a piece too.", "Check. Which reply keeps your pieces coordinated?"],
      tips: [
        "Rooks belong on open files.",
        "A knight on an outpost can be worth more than a rook.",
        "When ahead in material, trade pieces, not pawns.",
        "Don't rush pawn moves — they can never go back.",
      ],
      win: ["Good game. Look at where your pieces stood in the middlegame — that's where it was decided."],
      loss: ["Very nicely played. Your plan was clearer than mine."],
      draw: ["A balanced game. Draws teach a lot about defence."],
    },
    1600: {
      key: "karti", name: "Karti", role: "bot", level: "Tactical", style: "Attacks everything",
      bio: "Karti loves sharp positions, sacrifices and attacks on the king. Keep your pieces protected.",
      greeting: ["I'm Karti. Hope you like tactics, because I'm coming for your king.", "Let's make this sharp. No boring draws."],
      thinking: ["Is there a sacrifice here…?", "Calculating…", "Ooh, I smell a combination."],
      move: ["Try to handle that.", "Pressure's building.", "Your king looks lonely."],
      capture: ["Too slow!", "Thank you very much.", "I threw your piece out of a window."],
      check: ["Check! Run, king, run!", "Check. It's getting warm in there, isn't it?"],
      userGood: ["Okay, that was a real move.", "Respect. Didn't expect that."],
      userBlunder: ["Oh, you're giving me presents now?", "That looked like a mistake…"],
      userCapture: ["Fine, take it — I've got bigger plans.", "That was part of the plan. Probably."],
      win: ["Boom. Tactics win games!"],
      loss: ["Well played. You defended like a wall."],
      draw: ["A draw?! I wanted fireworks."],
    },
    1800: {
      key: "magnus", name: "Coach Magnus", role: "coach", level: "Advanced", style: "Deep calculation",
      bio: "Magnus is a seasoned master. He plays strong moves and gives precise feedback when you slip.",
      greeting: ["Good to meet you. I'll play properly — and I'll tell you when you miss something.", "Let's play a serious game. Calculate forcing lines first: checks, captures, threats."],
      thinking: ["Checks, captures, threats — in that order.", "Let me calculate this precisely."],
      move: ["Your move. What's my threat?", "Your turn. Compare at least two candidate moves.", "Over to you — consider my best reply before you commit."],
      capture: ["Material won. Look back: was that piece really defended?", "That was loose. Loose pieces drop off."],
      check: ["Check. Look for the reply that also creates a threat.", "Check. Precision matters here."],
      tips: [
        "Before every move, ask what your opponent's last move threatened.",
        "In sharp positions, calculate forcing moves first.",
        "Improve your worst piece when there's nothing to calculate.",
        "Prophylaxis: stop your opponent's plan before pursuing your own.",
      ],
      win: ["Good game. Go through it with the review — your critical moment is marked."],
      loss: ["Excellent play. You converted that cleanly."],
      draw: ["A fair draw. Precise defence."],
    },
  };

  function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function avatarUrl(persona) {
    return `/avatars/${persona.key}.svg`;
  }

  window.BotPersonas = { personas, pick, avatarUrl, get: (elo) => personas[elo] || null };
})();
