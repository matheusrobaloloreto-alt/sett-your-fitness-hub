import { expect, it } from "vitest";
import { enrollmentDeletionBlockers } from "./enrollmentDeletion";

it("explains payment and linked cycles", () => {
  expect(enrollmentDeletionBlockers(
    { id: "e1", payment_status: "paid", payment_date: "2026-09-21" },
    [
      { enrollment_id: "e1", status: "completed" }, { enrollment_id: "e1", status: "completed" },
      { enrollment_id: "e1", status: "active" }, { enrollment_id: "e1", status: "pending" },
      { enrollment_id: "other", status: "active" },
    ],
  )).toEqual(["Pagamento registrado em 21/09/2026", "4 ciclos de treino (2 concluídos, 1 em andamento)"]);
});

it("returns nothing for an empty enrollment", () => {
  expect(enrollmentDeletionBlockers({ id: "e1", payment_status: "pending", payment_date: null }, [])).toEqual([]);
  expect(enrollmentDeletionBlockers({ id: "e1", payment_status: "paid" }, [{ enrollment_id: "e1", status: "pending" }]))
    .toEqual(["Pagamento confirmado", "1 ciclo de treino"]);
});

it("treats the payment status case-insensitively, like the database guard", () => {
  expect(enrollmentDeletionBlockers({ id: "e1", payment_status: "PAID" }, [])).toEqual(["Pagamento confirmado"]);
});
