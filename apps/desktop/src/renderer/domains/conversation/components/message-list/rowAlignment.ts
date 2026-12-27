/**
 * Process rows pad their hover background, which would push their icon right of the text column.
 * Pulling a top-level row back by this much puts its icon on the centre line of the avatar in the
 * running status, and its title where the status text starts. Rows inside a group keep their inset.
 */
export const PROCESS_ROW_ALIGN = "-ml-[5px]";
