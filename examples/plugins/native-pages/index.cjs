// Local component gallery. Store only sample data for the lifetime of this activation.
module.exports = ctx => {
  for (const page of structuredClone(require("./pages.json"))) {
    const update = ctx.registerPage(page, ({ actionId, values, row }) => {
      if (actionId === "save") {
        const form = page.blocks.find(block => block.type === "form");
        for (const field of form.fields) {
          if (Object.hasOwn(values, field.key)) field.value = values[field.key];
        }
      }
      page.footer = row ? String(row.path) : { zh: "已执行 " + actionId, en: "Completed " + actionId };
      update(page);
    });
  }
};
