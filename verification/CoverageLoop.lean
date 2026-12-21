set_option maxRecDepth 10000

/-- Translation of the source-bound forward loop; fuel is its remaining length. -/
def scan (ok : Nat → Bool) (start : Nat) : Nat → Option Nat
  | 0 => none
  | fuel + 1 => if ok start then some start else scan ok (start + 1) fuel

theorem scan_contract_some (ok : Nat → Bool) (fuel start p : Nat)
    (h : scan ok start fuel = some p) :
    start ≤ p ∧ p < start + fuel ∧ ok p = true ∧
      (∀ k, start ≤ k → k < p → ok k = false) := by
  induction fuel generalizing start with
  | zero => simp [scan] at h
  | succ fuel ih =>
    by_cases hs : ok start = true
    · simp [scan, hs] at h
      subst p
      refine ⟨Nat.le_refl _, by omega, hs, ?_⟩
      intro k hk hk'
      omega
    · have h' : scan ok (start + 1) fuel = some p := by simpa [scan, hs] using h
      obtain ⟨lo, hi, pass, earlier⟩ := ih (start + 1) h'
      refine ⟨by omega, by omega, pass, ?_⟩
      intro k hk hk'
      by_cases he : k = start
      · subst k
        simpa using hs
      · exact earlier k (by omega) hk'

theorem scan_contract_none (ok : Nat → Bool) (fuel start : Nat)
    (h : scan ok start fuel = none) :
    ∀ k, start ≤ k → k < start + fuel → ok k = false := by
  induction fuel generalizing start with
  | zero =>
    intro k lo hi
    omega
  | succ fuel ih =>
    by_cases hs : ok start = true
    · simp [scan, hs] at h
    · have h' : scan ok (start + 1) fuel = none := by simpa [scan, hs] using h
      intro k lo hi
      by_cases he : k = start
      · subst k
        simpa using hs
      · exact ih (start + 1) h' k (by omega) (by omega)

theorem scan_equivalent_to_unordered_reference (ok : Nat → Bool)
    (fuel start : Nat) :
    scan ok start fuel = none ↔
      ¬ ∃ k, start ≤ k ∧ k < start + fuel ∧ ok k = true := by
  constructor
  · intro hn hex
    obtain ⟨k, hlo, hhi, hp⟩ := hex
    have := scan_contract_none ok fuel start hn k hlo hhi
    simp_all
  · intro h
    cases hs : scan ok start fuel with
    | none => rfl
    | some p =>
      obtain ⟨lo, hi, pass, _⟩ := scan_contract_some ok fuel start p hs
      exact False.elim (h ⟨p, lo, hi, pass⟩)

def coverageRecommendation (complexity threshold : Float) : Option Nat :=
  scan (fun p =>
    let missed := 1 - p.toFloat / 100
    decide (complexity * complexity * (missed * missed * missed) + complexity ≤ threshold))
    0 101

example : coverageRecommendation 5 6.6 = some 61 := by decide

theorem scan_matches_least_passing_spec (ok : Nat → Bool) (fuel start p : Nat) :
    scan ok start fuel = some p ↔
      (start ≤ p ∧ p < start + fuel ∧ ok p = true ∧
        ∀ k, start ≤ k → k < p → ok k = false) := by
  constructor
  · exact scan_contract_some ok fuel start p
  · rintro ⟨lo, hi, pass, earlier⟩
    cases hs : scan ok start fuel with
    | none =>
      have hf := scan_contract_none ok fuel start hs p lo hi
      simp_all
    | some q =>
      obtain ⟨qlo, _, qpass, qearlier⟩ := scan_contract_some ok fuel start q hs
      have hpq : p = q := by
        rcases Nat.lt_trichotomy p q with hp | he | hq
        · have hf := qearlier p lo hp
          simp_all
        · exact he
        · have hf := earlier q qlo hq
          simp_all
      exact congrArg some hpq.symm
