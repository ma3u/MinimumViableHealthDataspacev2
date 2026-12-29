/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// Turbopack in Next 15 cannot read a line break inside the brackets of
// ::view-transition-group( name ), which @scalar/api-reference-react's
// stylesheet has. This loader takes the white space out; the rule means the
// same. Only `next dev --turbopack` uses it (next.config.js), the production
// build is webpack's.
module.exports = function tightenViewTransitions(css) {
  return css.replace(
    /(::view-transition-[a-z-]+\()\s*([^()]*?)\s*\)/g,
    (_match, start, name) => `${start}${name})`,
  );
};
