# Night Shift evidence checklist

Follow the [event rules](https://www.wemakedevs.org/hackathons/nightshift/rules) and [submission instructions](https://www.wemakedevs.org/hackathons/nightshift).

## Before the unattended run

- Verify the [main gate](https://sonarcloud.io/dashboard?id=JensonCode007_Your-Shift) on the actual submission commit and retain the [Actions evidence](https://github.com/JensonCode007/Your-Shift/actions). Never change the event quality gate.
- Finish the Omega scheduler, bounded work queue, retry and backoff policy, durable progress, safe shutdown and morning report. Schedule useful independent work across the window. Sleeping after a single proof does not demonstrate six hours of work.
- Provide an explicit shift budget. A fresh local proof requires Scout and Engineer requests. The Phase 2B ledger is separate and must not be reset to imply unused calls.
- Check Docker Desktop is running with Linux containers, the pinned worker and verifier images are loaded, Ollama has Qwen locally and the machine has sufficient free RAM. Use AC power and prevent sleep or scheduled restarts. Run a short smoke shift under the same account first.
- Start a standalone process after preflight. Keep publication, merge and human decisions deferred. Do not approve prompts or otherwise intervene during the six consecutive hours. Log UTC start and end, actual agent activity, failures, retries, trace IDs, checkpoints and completed work. Preserve interrupted attempts. Start a fresh full window if human intervention is needed.
- Keep raw evidence private. Review and redact the actual log before explicitly adding an approved copy under runs/ in Git. Never upload credentials, raw model transcripts or private repository content.

## Submission

- Public licensed repository, instructions, tool attribution and actual six-hour log.
- Passing main SonarQube Cloud gate and link. The lab gate is an additional project control.
- Demonstrate interruption and resumption without duplicate effects. Label the recorded-input recovery drill accurately. Show real agent execution and Tirion development in a video of at most three minutes.
- Submit the links and feedback form by December 23 at 11:59 PM IST. Social posts are optional for the social prize.
