import type { SampleStage } from "@/lib/preview/stageSample";
import { observations, type Fields } from "@/lib/preview/worksheetReading";
import styles from "./kit.module.css";

export default function WorksheetReading({ stage, fields, update }: {
  stage: SampleStage;
  fields: Fields;
  update: (values: Fields) => void;
}) {
  const number = (key: keyof Fields, label: string, decimal = false) => (
    <label>{label}
      <input inputMode={decimal ? "decimal" : "numeric"} type="text" value={fields[key] ?? ""}
        autoComplete="off" spellCheck={false} aria-describedby="reading-hint"
        onChange={e => update({ ...fields, [key]: e.target.value.slice(0, 32) })} />
    </label>
  );

  return <fieldset className={styles.reading}>
    {stage === "Growth" ? <>
      <legend>Compare one group over 48 hours</legend>
      <p id="reading-hint">Count each person once per step in the same channel. The rate is finished ÷ reached.</p>
      <div>{number("reached", "Reached")}{number("started", "Started")}{number("finished", "Finished")}</div>
    </> : stage === "Revenue" ? <>
      <legend>Compare monthly costs</legend>
      <p id="reading-hint">Use one currency throughout. Cost per use × monthly uses estimates current spending. These are hypothetical figures.</p>
      <div>{number("cost", "Cost per use", true)}{number("frequency", "Uses per month")}{number("price", "Monthly price", true)}</div>
    </> : <>
      <legend>{observations[stage].question}</legend>
      {observations[stage].choices.map(([label]) =>
        <button key={label} type="button" aria-pressed={fields.finding === label}
          onClick={() => update({ finding: label })}>{label}</button>)}
    </>}
  </fieldset>;
}
