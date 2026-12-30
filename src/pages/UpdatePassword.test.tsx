import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import UpdatePassword from "./UpdatePassword";
import { BREACHED_PASSWORD_MESSAGE, isPasswordBreached } from "@/lib/passwordBreach";
import { toast } from "@/hooks/use-toast";

const updateUser = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { updateUser: (...args: unknown[]) => updateUser(...args) } },
}));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));

const breached = vi.mocked(isPasswordBreached);

const fillAndSubmit = (password: string) => {
  render(
    <MemoryRouter>
      <UpdatePassword />
    </MemoryRouter>,
  );
  const [pwd, confirm] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="password"]'));
  fireEvent.change(pwd, { target: { value: password } });
  fireEvent.change(confirm, { target: { value: password } });
  fireEvent.submit(pwd.closest("form")!);
};

describe("UpdatePassword – senha vazada", () => {
  beforeEach(() => {
    updateUser.mockReset().mockResolvedValue({ error: null });
    breached.mockReset().mockResolvedValue(false);
    vi.mocked(toast).mockReset();
  });

  it("não troca a senha quando ela aparece em vazamentos", async () => {
    breached.mockResolvedValue(true);
    fillAndSubmit("123456");
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ title: BREACHED_PASSWORD_MESSAGE, variant: "destructive" }));
    expect(updateUser).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).not.toBeDisabled();
  });

  it("troca normalmente quando não aparece ou quando a checagem não responde", async () => {
    breached.mockResolvedValue(null);
    fillAndSubmit("uma-senha-forte-2027");
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ password: "uma-senha-forte-2027" }));
  });
});
