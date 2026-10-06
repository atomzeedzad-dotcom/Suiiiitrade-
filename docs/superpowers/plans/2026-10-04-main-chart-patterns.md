# Main chart pattern integration

User correction: prototype must appear on the existing technical chart, using its existing market-data endpoint; separate CSV page is insufficient. User authorized implementation and production deploy.

- Keep existing main/secondary trendline controls. Add independent pattern geometry overlay, on by default in purpose modes, separate from candle markers.
- Automatically choose the most recent drawable chart pattern, or let user choose another detected pattern. Never create a pattern when none qualifies.
- Show name, date, forming/confirmed state, directional interpretation, measured target and invalidation when present. Targets are geometric scenarios, not model forecasts. No learned weights or accuracy claims.
- Preserve chart zoom. Solid pattern geometry with sampled linear-price interpolation on log charts, positive finite coordinates and existing-bar timestamps only.
- Synchronize sidebar selection and overlay controls; explicitly report empty, hidden, and loading states.
- Check inline syntax and exercise existing rendering with fixtures; independent review before deploy; verify deployed HTML and real technical API.
