export default function CharterPage() {
  return (
    <article>
      <h1>Privacy & Safety Charter</h1>
      <p>
        Giv'er is a chronological town square built in Canada and open to anyone, anywhere. The product is
        built around privacy, safety, and a refusal to sell attention. This charter describes the commitments
        the platform makes to the people who use it.
      </p>
      <h2>Privacy by default</h2>
      <ul>
        <li>We collect only what the service needs: account details, posts, safety actions, and session records.</li>
        <li>You can export your data as JSON from the Privacy & Security Center.</li>
        <li>You can delete your account and the data tied to it. Deletion cascades through posts, sessions, and related records.</li>
        <li>Passwords are stored with scrypt. Sessions use HttpOnly cookies. We do not keep plaintext credentials.</li>
        <li>New accounts receive one-time recovery codes for password reset. Only salted hashes of those codes are stored.</li>
        <li>You can limit account visibility, hide follow lists, and opt out of search indexing.</li>
      </ul>
      <h2>Zero tracking</h2>
      <p>
        Giv'er does not load third-party analytics, advertising pixels, or external tracking scripts.
        There is no ad-revenue incentive to amplify outrage. The Latest feed is chronological.
        GIF search is proxied on the server, and attached GIFs are stored by Giv'er so your browser does not load media from GIPHY.
      </p>
      <h2>Anti-doxxing and anti-harassment</h2>
      <ul>
        <li>Posting personal phone numbers, government ID-like numbers, or street addresses is against the rules.</li>
        <li>The composer warns when a post looks like it contains that information.</li>
        <li>Image uploads are re-encoded on the server so EXIF and GPS metadata are stripped before storage.</li>
        <li>Hard block, mute, and keyword mute are available to every account.</li>
        <li>Reports use clear categories: doxxing, harassment, threats, impersonation, and spam.</li>
        <li>Moderators can hide or remove posts, warn or suspend accounts, or dismiss a report with a written reason.</li>
        <li>The person who filed a report can see its status and outcome in Safety Center.</li>
      </ul>
      <h2>What we will not do</h2>
      <p>
        We will not sell personal data, build advertising profiles, or treat harassment reports as an automated brush-off.
        Safety decisions are recorded so the outcome is visible.
      </p>
    </article>
  );
}
