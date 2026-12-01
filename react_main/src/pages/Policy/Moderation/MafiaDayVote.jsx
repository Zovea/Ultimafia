import React, { useContext, useEffect, useState } from "react";
import axios from "axios";
import { Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import { SiteInfoContext } from "Contexts";
import { useErrorAlert } from "components/Alerts";

export function MafiaDayVote() {
  const [rule, setRule] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const site = useContext(SiteInfoContext);
  const errorAlert = useErrorAlert();

  useEffect(() => {
    let active = true;
    axios.get("/api/mod/mafiaDayVote").then(({ data }) => {
      if (active) {
        setRule(data);
        setSaved(data);
      }
    }).catch(() => {
      if (active) setLoadFailed(true);
    });
    return () => { active = false; };
  }, []);

  if (loadFailed) return <p>Could not load Mafia Day vote settings.</p>;
  if (!rule) return <p>Loading Mafia Day vote settings…</p>;

  function change(key, value) {
    setRule(previous => ({ ...previous, [key]: value }));
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const next = rule.enabled
        ? { ...rule, percent: Number(rule.percent), seconds: Number(rule.seconds) }
        : { ...saved, enabled: false };
      const { data, headers } = await axios.post("/api/mod/mafiaDayVote", next);
      setRule(data);
      setSaved(data);
      if (headers["x-mod-log-warning"]) {
        site.showAlert("Settings saved. The moderation log could not be updated.", "warning");
      } else {
        site.showAlert("Day vote settings saved for new ranked and competitive Mafia games.", "success");
      }
    } catch (error) {
      errorAlert(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack component="form" spacing={1} onSubmit={save}>
      <Typography variant="h4">Mafia Day vote</Typography>
      <Typography>Applies to newly hosted ranked and competitive Mafia games. Fixed Day Length setups keep their timer.</Typography>
      <FormControlLabel label="Allow players to vote to shorten the Day with /end"
        control={<Checkbox checked={rule.enabled} disabled={busy} onChange={e => change("enabled", e.target.checked)} />} />
      {rule.enabled && <>
        <TextField label="Eligible players needed (%)" type="number" required disabled={busy}
          inputProps={{ min: 1, max: 100, step: 1 }} value={rule.percent} onChange={e => change("percent", e.target.value)} />
        <TextField label="Seconds left after a passing vote" type="number" required disabled={busy}
          inputProps={{ min: 1, max: 600, step: 1 }} value={rule.seconds} onChange={e => change("seconds", e.target.value)} />
        <FormControlLabel label="Switching between /end and /extend withdraws your earlier vote"
          control={<Checkbox checked={rule.cancelOpposing} disabled={busy}
            onChange={e => change("cancelOpposing", e.target.checked)} />} />
      </>}
      <Button type="submit" disabled={busy}>Save settings</Button>
    </Stack>
  );
}
