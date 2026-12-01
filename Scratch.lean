/-! 三角数を計算し、小さな例で確かめる。 -/

def triangle : Nat → Nat
  | 0 => 0
  | n + 1 => triangle n + (n + 1)

#eval triangle 6

example : triangle 4 = 10 := by
  decide
