// Copy this file to share-config.js and fill in your details.
// share-config.js is gitignored — it will not be committed.

module.exports = {
  // Your email address, used for --test mode
  testEmail: 'your.email@example.com',

  // Email subject line — can be a plain string or a function receiving firstName
  subject: (firstName) => `Your Bingo Card — [Event Name], ${firstName}!`,

  // Plain text body — used if htmlBody is not defined.
  // Receives the player's first name as an argument.
  body: (firstName) => [
    `Hi ${firstName},`,
    '',
    `Here's your personal Bingo card for [Event Name] on [Date, Time]!`,
    '',
    `Your card is attached. Have it open and ready when the game starts.`,
    '',
    `See you there!`,
    '',
    `[Your name]`,
  ].join('\n'),

  // Optional: rich HTML body. If defined, this takes priority over body above.
  // Receives the player's first name as an argument.
  // The card image is always sent as an attachment regardless of what you put here.
  //
  // htmlBody: (firstName) => `
  //   <html><body>
  //     <h2>Hi ${firstName}!</h2>
  //     <p>Here's your personal Bingo card for <strong>[Event Name]</strong>!</p>
  //     <p>Your card is attached — have it open and ready when the game starts.</p>
  //     <p>See you there! 🎲</p>
  //   </body></html>
  // `,
};
