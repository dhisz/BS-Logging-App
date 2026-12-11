/* foods.js — "My foods" for the carb counter: foods the user has entered
   before, with their carbs (and optional fiber) per serving. Kept on the
   phone only, in localStorage. Readings and meals are never touched.

   Food: { name: string, carbs: number (g per serving), fiber?: number (g per serving) } */
(function () {
  'use strict';

  const KEY = 'sugar-log-foods';
  const NET_KEY = 'sugar-log-net-carbs';
  const MAX = 40;

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } };
  const store = l => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch (e) { /* storage blocked */ } };
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

  /** Round to 1 decimal (12.5 g stays 12.5, 12.25 → 12.3). */
  const r1 = n => Math.round(n * 10) / 10;

  const SugarFoods = {
    /** Most recently used first. */
    all() { return load(); },

    /** Add or update a food by name and move it to the front. */
    save(food) {
      const name = (food.name || '').trim().slice(0, 60);
      if (!name || !(food.carbs >= 0)) return;
      const f = { name, carbs: r1(food.carbs) };
      if (food.fiber > 0) f.fiber = r1(food.fiber);
      const l = load().filter(x => !same(x.name, name));
      l.unshift(f);
      store(l.slice(0, MAX));
    },

    /** Move a food to the front when it's used again. */
    touch(name) {
      const l = load();
      const i = l.findIndex(x => same(x.name, name));
      if (i > 0) { l.unshift(l.splice(i, 1)[0]); store(l); }
    },

    remove(name) { store(load().filter(x => !same(x.name, name))); },

    /** "Subtract fiber (net carbs)" switch, remembered between meals. */
    getNet() { try { return localStorage.getItem(NET_KEY) === '1'; } catch (e) { return false; } },
    setNet(on) { try { localStorage.setItem(NET_KEY, on ? '1' : '0'); } catch (e) { /* blocked */ } },

    /** Carbs for one item: (carbs − fiber if net) × servings, never below 0. */
    itemCarbs(item, net) {
      const per = Math.max(0, item.carbs - (net && item.fiber ? item.fiber : 0));
      return r1(per * item.servings);
    },
    r1
  };

  window.SugarFoods = SugarFoods;
})();
