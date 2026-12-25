import { QueryClientProvider } from "@tanstack/react-query";
import { type ComponentProps, useState } from "react";
import { RouterProvider } from "react-router/dom";

import { createQueryClient } from "./services/query-client";

export function App({ router }: Pick<ComponentProps<typeof RouterProvider>, "router">) {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
