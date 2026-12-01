// Prints an ADMIN_USERS entry for a username and password.
//   npm run hash-password -- <username>            (prompts for the password)
//   npm run hash-password -- <username> <password>
import readline from 'node:readline/promises';
import { hashPassword } from '../server/auth.js';

const [username, given] = process.argv.slice(2);
if (!username || /[:,\s]/.test(username)) {
  console.error('Usage: npm run hash-password -- <username> [password]   (username may not contain ":", "," or spaces)');
  process.exit(1);
}
let password = given;
if (!password) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  password = await rl.question('Password: ');
  rl.close();
}
if (password.length < 10) {
  console.error('Choose a password of at least 10 characters.');
  process.exit(1);
}
console.log(`${username.toLowerCase()}:${await hashPassword(password)}`);
