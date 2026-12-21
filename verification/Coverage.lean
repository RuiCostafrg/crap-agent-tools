set_option maxRecDepth 10000

/-- Pick the first passing candidate in the listed order. -/
def firstPass (ok : Nat → Bool) : List Nat → Option Nat
  | [] => none
  | x :: xs => if ok x then some x else firstPass ok xs

theorem firstPass_sound (ok : Nat → Bool) (xs : List Nat) (p : Nat)
    (h : firstPass ok xs = some p) : p ∈ xs ∧ ok p = true := by
  induction xs with
  | nil => simp [firstPass] at h
  | cons x xs ih =>
    by_cases hx : ok x = true
    · simp [firstPass, hx] at h
      subst p
      simp [hx]
    · have h' : firstPass ok xs = some p := by simpa [firstPass, hx] using h
      obtain ⟨hm, hp⟩ := ih h'
      exact ⟨List.mem_cons_of_mem _ hm, hp⟩

theorem firstPass_complete (ok : Nat → Bool) (xs : List Nat)
    (h : firstPass ok xs = none) : ∀ p ∈ xs, ok p = false := by
  induction xs with
  | nil => simp
  | cons x xs ih =>
    by_cases hx : ok x = true
    · simp [firstPass, hx] at h
    · have h' : firstPass ok xs = none := by simpa [firstPass, hx] using h
      intro p hp
      rcases List.mem_cons.mp hp with he | hm
      · subst p
        simpa using hx
      · exact ih h' p hm

def gate (cc threshold : Float) (percent : Nat) : Bool :=
  let missed := 1 - percent.toFloat / 100
  decide (cc * cc * (missed * missed * missed) + cc ≤ threshold)

example : firstPass (gate 5 6.6) (List.range 101) = some 61 := by decide
example : firstPass (gate 5 6.6) [60] = none := by decide
